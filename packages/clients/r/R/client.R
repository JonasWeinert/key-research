# Key's local API (docs/api/README.md): finding Key, pairing, the workspace, key_run(), events.
# The functions for each action (key_<namespace>_<action>()) are generated in actions.R.

key_user_data <- function() {
  dir <- Sys.getenv("KEY_USER_DATA")
  if (nzchar(dir)) return(dir)
  sys <- Sys.info()[["sysname"]]
  if (identical(sys, "Darwin")) return(file.path(path.expand("~"), "Library", "Application Support", "Key"))
  if (identical(sys, "Windows")) return(file.path(Sys.getenv("APPDATA", path.expand("~")), "Key"))
  file.path(Sys.getenv("XDG_CONFIG_HOME", file.path(path.expand("~"), ".config")), "Key")
}

key_find_url <- function() {
  url <- Sys.getenv("KEY_API_URL")
  if (nzchar(url)) return(sub("/$", "", url))
  file <- file.path(key_user_data(), "plugins", "org.key.api", "connection.json")
  if (file.exists(file)) {
    connection <- tryCatch(jsonlite::fromJSON(file), error = function(e) NULL)
    if (!is.null(connection$url)) return(sub("/$", "", connection$url))
  }
  "http://127.0.0.1:47616"
}

#' A connection to Key
#'
#' @param url Key's address; defaults to KEY_API_URL, the connection file Key writes while its
#'   API listens, or http://127.0.0.1:47616.
#' @param token The client's token; defaults to KEY_API_TOKEN. See [key_pair()].
#' @param workspace A workspace id or name; defaults to KEY_WORKSPACE, else the first workspace
#'   the token may use.
#' @return A client (an environment) for the other functions.
#' @export
key_client <- function(url = NULL, token = NULL, workspace = NULL) {
  client <- new.env(parent = emptyenv())
  client$url <- if (is.null(url)) key_find_url() else sub("/$", "", url)
  client$token <- if (is.null(token)) Sys.getenv("KEY_API_TOKEN", unset = NA) else token
  client$workspace <- if (is.null(workspace)) Sys.getenv("KEY_WORKSPACE", unset = NA) else workspace
  client$resolved <- !is.null(workspace)
  class(client) <- "key_client"
  client
}

key_request <- function(client, method, path, body = NULL, query = list(), auth = TRUE, timeout = 120) {
  req <- httr2::request(paste0(client$url, path))
  req <- httr2::req_method(req, method)
  req <- httr2::req_timeout(req, timeout)
  if (length(query)) req <- do.call(httr2::req_url_query, c(list(req), query))
  if (auth) {
    if (is.na(client$token) || !nzchar(client$token)) stop("No token: pair with key_pair() or set KEY_API_TOKEN", call. = FALSE)
    req <- httr2::req_auth_bearer_token(req, client$token)
  }
  if (!is.null(body)) req <- httr2::req_body_raw(req, jsonlite::toJSON(body, auto_unbox = TRUE, null = "null", digits = NA), type = "application/json")
  req <- httr2::req_error(req, is_error = function(resp) FALSE)
  resp <- tryCatch(httr2::req_perform(req), error = function(e) stop(sprintf("Key does not answer at %s: is it open with its local API on? (%s)", client$url, conditionMessage(e)), call. = FALSE))
  text <- httr2::resp_body_string(resp)
  answer <- if (nzchar(text)) jsonlite::fromJSON(text, simplifyVector = TRUE, simplifyDataFrame = TRUE, simplifyMatrix = FALSE) else NULL
  if (httr2::resp_status(resp) >= 400) {
    err <- answer$error
    stop(sprintf("%s: %s", err$code %||% "http_error", err$message %||% text), call. = FALSE)
  }
  answer
}

`%||%` <- function(a, b) if (is.null(a)) b else a

#' Ask the person at Key to allow this client
#'
#' Key shows a sheet with the client's name and a code; the call waits for the answer. Store the
#' token in your secret store: Key shows it only once.
#' @param client A client from [key_client()].
#' @param name The name Key shows.
#' @param read_only Ask for read-only access.
#' @param workspace The workspace (id) whose window asks.
#' @return The token (also kept in the client).
#' @export
key_pair <- function(client, name, read_only = FALSE, workspace = NULL) {
  code <- sprintf("%03d-%03d", sample(0:999, 1), sample(0:999, 1))
  message("Key asks to allow this client; check that it shows the code ", code)
  answer <- key_request(client, "POST", "/v1/pair", body = c(list(name = name, code = code, readOnly = read_only), if (!is.null(workspace)) list(workspace = workspace)), auth = FALSE, timeout = 600)
  client$token <- answer$token
  if (!is.null(answer$workspaceId) && is.na(client$workspace)) {
    client$workspace <- answer$workspaceId
    client$resolved <- TRUE
  }
  invisible(answer$token)
}

#' This client's grant and the workspaces it may use
#' @param client A client from [key_client()].
#' @export
key_session <- function(client) key_request(client, "GET", "/v1/session")

#' Revoke this client in Key
#' @param client A client from [key_client()].
#' @export
key_logout <- function(client) {
  key_request(client, "DELETE", "/v1/session")
  client$token <- NA
  invisible(NULL)
}

key_workspace <- function(client) {
  if (!isTRUE(client$resolved)) {
    workspaces <- key_session(client)$workspaces
    if (is.na(client$workspace)) {
      if (!length(workspaces$id)) stop("This client may use no workspace", call. = FALSE)
      client$workspace <- workspaces$id[[1]]
    } else {
      hit <- which(workspaces$id == client$workspace | workspaces$name == client$workspace)
      if (length(hit)) client$workspace <- workspaces$id[[hit[[1]]]]
    }
    client$resolved <- TRUE
  }
  client$workspace
}

#' The actions this client may call, with their schemas
#' @param client A client from [key_client()].
#' @export
key_actions <- function(client) key_request(client, "GET", "/v1/actions", query = list(workspaceId = key_workspace(client)))

key_array <- function(x) if (is.null(x)) NULL else as.list(x)

#' Run an action
#'
#' @param client A client from [key_client()].
#' @param name The action, e.g. "library.source.search".
#' @param params A named list of parameters. Use `I()` or a list for a one-element array.
#' @return The action's result, parsed from JSON (records become data frames).
#' @export
key_run <- function(client, name, params = list()) {
  params <- Filter(Negate(is.null), params)
  workspace <- key_workspace(client)
  if (isTRUE(key_actions_workspace[name]) && is.null(params$workspaceId)) params$workspaceId <- workspace
  if (!length(params)) params <- structure(list(), names = character())
  answer <- key_request(client, "POST", paste0("/v1/actions/", name), body = params, query = list(workspaceId = workspace))
  if (!isTRUE(answer$ok)) stop(sprintf("%s: %s", answer$error$code %||% "execution_failed", answer$error$message %||% "The action failed"), call. = FALSE)
  answer$result
}

#' Key's server-sent events
#'
#' Calls `callback(event)` for each event (`event$type`: "change" or "action-result",
#' `event$id`, `event$data` parsed from JSON) until it returns FALSE or the stream ends.
#' @param client A client from [key_client()].
#' @param callback A function of one event.
#' @param cursor A kernel cursor (`k<seq>`) to resume after.
#' @param last_event_id The last event's id, to resume after.
#' @export
key_events <- function(client, callback, cursor = NULL, last_event_id = NULL) {
  req <- httr2::request(paste0(client$url, "/v1/events"))
  req <- do.call(httr2::req_url_query, c(list(req), list(workspaceId = key_workspace(client)), if (!is.null(cursor)) list(cursor = cursor)))
  req <- httr2::req_auth_bearer_token(req, client$token)
  req <- httr2::req_headers(req, Accept = "text/event-stream")
  if (!is.null(last_event_id)) req <- httr2::req_headers(req, `Last-Event-ID` = last_event_id)
  con <- httr2::req_perform_connection(req)
  on.exit(close(con))
  repeat {
    event <- httr2::resp_stream_sse(con)
    if (is.null(event)) break
    data <- tryCatch(jsonlite::fromJSON(event$data), error = function(e) event$data)
    if (identical(callback(list(type = event$type, id = event$id, data = data)), FALSE)) break
  }
  invisible(NULL)
}
