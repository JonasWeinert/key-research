//! login, logout, status and workspaces.

use crate::api::{self, Client, Session};
use crate::cli::{Login, Logout, WorkspacesCommand};
use crate::connection;
use crate::error::{Class, CliError, Result};
use crate::output::Style;
use crate::store::{self, Config};
use crate::{Ctx, read_stdin};
use serde_json::{Value, json};

fn hostname() -> String {
    let mut buffer = [0u8; 256];
    let ok = unsafe { libc::gethostname(buffer.as_mut_ptr().cast(), buffer.len()) } == 0;
    let name = if ok {
        String::from_utf8_lossy(&buffer[..buffer.iter().position(|b| *b == 0).unwrap_or(0)])
            .to_string()
    } else {
        String::new()
    };
    let name = name.trim_end_matches(".local").to_string();
    if name.is_empty() {
        "this Mac".into()
    } else {
        name
    }
}

/// A six-digit code shown in both places, so the person can tell this request from another.
fn pairing_code() -> String {
    use std::io::Read;
    let mut bytes = [0u8; 4];
    let random = std::fs::File::open("/dev/urandom")
        .and_then(|mut f| f.read_exact(&mut bytes))
        .is_ok();
    let n = if random {
        u32::from_le_bytes(bytes)
    } else {
        std::process::id().wrapping_mul(2654435761)
    };
    let n = n % 1_000_000;
    format!("{:03}-{:03}", n / 1000, n % 1000)
}

fn grant_summary(grant: &Value) -> String {
    let access = if grant["readOnly"].as_bool().unwrap_or(true) {
        "read only"
    } else if grant["preapprovedDestructive"].as_bool().unwrap_or(false) {
        "read and write, destructive actions without asking"
    } else {
        "read and write; Key asks before destructive actions"
    };
    let actions = match grant["actionNames"].as_array() {
        Some(list) => format!(
            ", {} action rule{}",
            list.len(),
            if list.len() == 1 { "" } else { "s" }
        ),
        None => String::new(),
    };
    format!("{access}{actions}")
}

fn workspaces_summary(grant: &Value, session_workspaces: &[api::Workspace]) -> String {
    let names: Vec<&str> = session_workspaces.iter().map(|w| w.name.as_str()).collect();
    if grant["workspaceIds"].is_null() {
        format!("all workspaces ({})", names.join(", "))
    } else {
        names.join(", ")
    }
}

fn remember(client: &Value, workspace: Option<&api::Workspace>) -> Result<()> {
    Config {
        client_id: client["id"].as_str().map(str::to_string),
        client_name: client["name"].as_str().map(str::to_string),
        workspace_id: workspace.map(|w| w.id.clone()),
        workspace_name: workspace.map(|w| w.name.clone()),
    }
    .save()
}

pub fn login(ctx: &mut Ctx, args: Login) -> Result<()> {
    let (endpoint, info) = if ctx.global.launch {
        connection::launch(ctx.global.url.as_deref(), !ctx.out.human())?
    } else {
        let endpoint = connection::discover(ctx.global.url.as_deref())?;
        let info = connection::info(&endpoint)?;
        (endpoint, info)
    };
    if args.token_stdin {
        let token = read_stdin()?.trim().to_string();
        if !store::valid_token(&token) {
            return Err(CliError::new(
                Class::Unauthorized,
                "invalid_token",
                "That isn't a Key API token (key_ followed by 43 characters)",
            ));
        }
        let client = Client {
            endpoint,
            info,
            token: token.clone(),
            token_source: store::TokenSource::File,
        };
        let session = client.session()?;
        let source = store::save_token(&token)?;
        let workspace = pick_workspace(ctx, &session)?;
        remember(&session.client, workspace.as_ref())?;
        return report_login(ctx, &session, workspace.as_ref(), source);
    }
    if !info.pairing {
        return Err(CliError::new(Class::Failure, "pairing_unavailable", "This Key can't pair from the command line")
            .hint("Update Key, or add a client in Settings → Local API and run `key login --token-stdin`."));
    }
    let code = pairing_code();
    let name = args
        .name
        .unwrap_or_else(|| format!("key on {}", hostname()));
    let mut request = json!({ "name": name, "code": code, "readOnly": args.read_only });
    if let Some(workspace) = ctx
        .global
        .workspace
        .clone()
        .or_else(|| std::env::var("KEY_WORKSPACE").ok())
        .filter(|w| !w.trim().is_empty())
    {
        request["workspace"] = json!(workspace);
    }
    if ctx.out.human() {
        eprintln!("Key is asking you to allow “{name}”.");
        eprintln!(
            "Check that Key shows the code {} and choose what it may do.",
            ctx.out.paint(Style::Bold, &code)
        );
        eprintln!("{}", ctx.out.paint(Style::Dim, "Waiting for Key…"));
    }
    let answer = api::pair(&endpoint, &request)?;
    let token = answer["token"]
        .as_str()
        .filter(|t| store::valid_token(t))
        .ok_or_else(|| CliError::failure("Key's pairing answer has no token"))?;
    let source = store::save_token(token)?;
    let session = Session::from_json(&answer)?;
    let chosen = answer["workspaceId"]
        .as_str()
        .and_then(|id| session.workspaces.iter().find(|w| w.id == id))
        .cloned()
        .or_else(|| session.workspaces.first().cloned());
    remember(&session.client, chosen.as_ref())?;
    report_login(ctx, &session, chosen.as_ref(), source)
}

fn pick_workspace(ctx: &Ctx, session: &Session) -> Result<Option<api::Workspace>> {
    let wanted = ctx
        .global
        .workspace
        .clone()
        .or_else(|| std::env::var("KEY_WORKSPACE").ok())
        .filter(|w| !w.trim().is_empty());
    Ok(match wanted {
        Some(w) => Some(
            session
                .workspaces
                .iter()
                .find(|x| x.id == w || x.name.eq_ignore_ascii_case(&w))
                .cloned()
                .ok_or_else(|| {
                    CliError::not_found(
                        "unknown_workspace",
                        format!("No workspace `{w}` for this client"),
                    )
                })?,
        ),
        None => session.workspaces.first().cloned(),
    })
}

fn report_login(
    ctx: &Ctx,
    session: &Session,
    workspace: Option<&api::Workspace>,
    source: store::TokenSource,
) -> Result<()> {
    ctx.out.json(&json!({
        "client": { "id": session.client["id"], "name": session.client["name"], "createdAt": session.client["createdAt"] },
        "grant": session.grant(),
        "workspace": workspace.map(|w| json!({"id": w.id, "name": w.name})),
        "workspaces": session.workspaces.iter().map(|w| json!({"id": w.id, "name": w.name})).collect::<Vec<_>>(),
        "tokenStore": source.label(),
    }));
    ctx.out.success(format!(
        "Paired as “{}”: {}",
        session.client["name"].as_str().unwrap_or("key"),
        grant_summary(session.grant())
    ));
    ctx.out.line(format!(
        "  Workspaces  {}",
        workspaces_summary(session.grant(), &session.workspaces)
    ));
    if let Some(w) = workspace {
        ctx.out.line(format!("  Default     {}", w.name));
    }
    ctx.out
        .line(format!("  Token       saved in the {}", source.label()));
    Ok(())
}

pub fn logout(ctx: &mut Ctx, args: Logout) -> Result<()> {
    let stored = store::load_token()?;
    let mut revoked = false;
    if !args.keep_client
        && let Some((token, source)) = &stored
    {
        if *source == store::TokenSource::Environment {
            return Err(CliError::usage(
                "The token comes from KEY_API_TOKEN; unset it, and revoke the client in Key Settings → Local API",
            ));
        }
        let endpoint = connection::discover(ctx.global.url.as_deref())?;
        match connection::info(&endpoint) {
            Ok(info) => {
                Client { endpoint, info, token: token.clone(), token_source: *source }.revoke()?;
                revoked = true;
            }
            Err(_) => ctx.out.note("Key isn't running, so the client stays listed in Settings → Local API; remove it there."),
        }
    }
    let forgot = store::delete_token()?;
    Config::forget()?;
    ctx.out
        .json(&json!({ "forgotToken": forgot, "revoked": revoked }));
    if forgot || revoked {
        ctx.out.success(if revoked {
            "Logged out; Key no longer accepts this command line"
        } else {
            "Logged out; the token is forgotten here"
        });
    } else {
        ctx.out.line("Not logged in.");
    }
    Ok(())
}

pub fn status(ctx: &mut Ctx) -> Result<()> {
    let endpoint = connection::discover(ctx.global.url.as_deref())?;
    let info = if ctx.global.launch {
        connection::launch(ctx.global.url.as_deref(), !ctx.out.human()).map(|(_, info)| info)
    } else {
        connection::info(&endpoint)
    };
    let mut report = json!({
        "cli": { "version": env!("CARGO_PKG_VERSION") },
        "app": { "running": info.is_ok(), "url": endpoint.url(), "source": endpoint.source },
        "auth": { "paired": false, "connected": false },
        "workspace": null,
        "workspaces": [],
    });
    let mut problem: Option<CliError> = None;
    match &info {
        Ok(info) => {
            report["app"]["name"] = json!(info.name);
            report["app"]["version"] = json!(info.version);
            report["app"]["api"] = json!(info.api);
        }
        Err(error) => problem = Some(error.clone()),
    }
    if let Some((_, source)) = store::load_token()? {
        report["auth"]["paired"] = json!(true);
        report["auth"]["tokenSource"] = json!(source.label());
    } else if problem.is_none() {
        problem = Some(
            CliError::new(Class::Unauthorized, "no_token", "Not paired with Key")
                .hint("Run `key login`."),
        );
    }
    if problem.is_none() {
        match ctx.session().cloned() {
            Ok(session) => {
                report["auth"]["connected"] = json!(true);
                report["auth"]["client"] = json!({ "id": session.client["id"], "name": session.client["name"], "createdAt": session.client["createdAt"] });
                report["auth"]["grant"] = session.grant().clone();
                report["workspaces"] = json!(
                    session
                        .workspaces
                        .iter()
                        .map(|w| json!({"id": w.id, "name": w.name}))
                        .collect::<Vec<_>>()
                );
                if let Ok(id) = ctx.workspace() {
                    let name = session
                        .workspaces
                        .iter()
                        .find(|w| w.id == id)
                        .map(|w| w.name.clone());
                    report["workspace"] = json!({ "id": id, "name": name });
                }
            }
            Err(error) => problem = Some(error),
        }
    }
    if let Some(error) = &problem {
        report["error"] = error.to_json()["error"].clone();
    }
    ctx.out.json(&report);
    if ctx.out.human() {
        let out = &ctx.out;
        let yes = |ok: bool, text: &str| {
            if ok {
                format!("{} {text}", out.paint(Style::Green, "●"))
            } else {
                format!("{} {text}", out.paint(Style::Red, "●"))
            }
        };
        let app = &report["app"];
        let running = app["running"].as_bool().unwrap_or(false);
        println!(
            "{:<12}{}",
            "Key",
            yes(
                running,
                &if running {
                    format!(
                        "running{}",
                        app["version"]
                            .as_str()
                            .map(|v| format!(", version {v}"))
                            .unwrap_or_default()
                    )
                } else {
                    "not running".into()
                }
            )
        );
        println!(
            "{:<12}{} {}",
            "API",
            endpoint.url(),
            out.paint(Style::Dim, &format!("({})", endpoint.source))
        );
        let auth = &report["auth"];
        let connected = auth["connected"].as_bool().unwrap_or(false);
        let paired = auth["paired"].as_bool().unwrap_or(false);
        let state = if connected {
            format!(
                "connected as “{}”",
                auth["client"]["name"].as_str().unwrap_or_default()
            )
        } else if paired {
            "token saved, not connected".into()
        } else {
            "not paired".into()
        };
        println!("{:<12}{}", "Client", yes(connected, &state));
        if connected {
            println!("{:<12}{}", "Access", grant_summary(&auth["grant"]));
            let names: Vec<&str> = report["workspaces"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|w| w["name"].as_str())
                .collect();
            println!(
                "{:<12}{}",
                "Workspaces",
                if auth["grant"]["workspaceIds"].is_null() {
                    format!("all ({})", names.join(", "))
                } else {
                    names.join(", ")
                }
            );
            if let Some(name) = report["workspace"]["name"].as_str() {
                println!("{:<12}{}", "Default", name);
            }
            if let Some(source) = auth["tokenSource"].as_str() {
                println!("{:<12}{}", "Token", out.paint(Style::Dim, source));
            }
        }
        println!("{:<12}{}", "CLI", env!("CARGO_PKG_VERSION"));
        if let Some(error) = &problem {
            println!();
            println!("{}", error.message);
            if let Some(hint) = &error.hint {
                println!("{}", out.paint(Style::Dim, hint));
            }
        }
    }
    match problem {
        // The status is already printed; exit with the problem's class.
        Some(error) => Err(CliError {
            code: "reported".into(),
            ..error
        }),
        None => Ok(()),
    }
}

pub fn workspaces(ctx: &mut Ctx, command: Option<WorkspacesCommand>) -> Result<()> {
    let session = ctx.session()?.clone();
    match command.unwrap_or(WorkspacesCommand::List) {
        WorkspacesCommand::List => {
            let current = ctx.workspace().ok();
            ctx.out.json(&json!({
                "default": current,
                "workspaces": session.workspaces.iter().map(|w| json!({"id": w.id, "name": w.name, "default": Some(&w.id) == current.as_ref()})).collect::<Vec<_>>(),
            }));
            let rows: Vec<Vec<String>> = session
                .workspaces
                .iter()
                .map(|w| {
                    vec![
                        w.id.clone(),
                        format!(
                            "{}{}",
                            w.name,
                            if Some(&w.id) == current.as_ref() {
                                "  (default)"
                            } else {
                                ""
                            }
                        ),
                    ]
                })
                .collect();
            ctx.out.table(&["ID", "NAME"], &rows);
            Ok(())
        }
        WorkspacesCommand::Use { workspace } => {
            let found = crate::find_workspace(&session, &workspace)?;
            let mut config = Config::load();
            config.workspace_id = Some(found.id.clone());
            config.workspace_name = Some(found.name.clone());
            config.save()?;
            ctx.out
                .json(&json!({"default": {"id": found.id, "name": found.name}}));
            ctx.out
                .success(format!("Commands now use “{}”", found.name));
            Ok(())
        }
    }
}
