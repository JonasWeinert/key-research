# `key`, Key's command line

`key` searches, adds, cites and opens your library from Terminal, and runs any action in Key.
It talks to the running app over the local API ([docs/api/README.md](api/README.md)) as a
client with its own token and grants, like any other API client. It is the app plugin
`org.key.cli` (`plugins/org.key.cli/manifest.json`, a plugin package); its code is `plugins/org.key.cli/crates/key-cli` (Rust, a
single binary with no Node dependency).

## Install

- **From Key:** Settings → Command Line → **Install Command-Line Tool**. Key links its bundled
  binary (`Key.app/Contents/Resources/bin/key`) into `~/.local/bin` (no password) or
  `/usr/local/bin` (all users; when Key can't write there, Settings shows the `sudo ln -sf …`
  command to run). If the folder isn't on your shell's PATH, Settings shows the line to add.
- **For development:** `cargo install --path plugins/org.key.cli/crates/key-cli`, or
  `cargo build --manifest-path plugins/org.key.cli/crates/key-cli/Cargo.toml` and use `target/debug/key`.
- Packaging: `npm run build:backend:release` builds it with the other Rust binaries into
  `target/backend/release/key`; electron-builder copies it to `Resources/bin/key`.

Shell completion, generated from the live catalogue (run again after Key gains actions):

```sh
key completion zsh > ~/.zfunc/_key        # with fpath+=(~/.zfunc) before compinit
key completion bash > ~/.local/share/bash-completion/completions/key
key completion fish > ~/.config/fish/completions/key.fish
```

## Connect

Turn on **Key Settings → Local API → Allow local connections** first.

```sh
key login                 # Key shows a sheet with a six-digit code; choose what it may do
key login --read-only     # puts Read Only first in that sheet
key login -w Thesis       # ask on the Thesis window; unticked "every workspace" means Thesis only
key status                # running? connected? grants, default workspace, version
key workspaces            # the workspaces this client may use
key workspaces use Teaching
key logout                # revokes this client in Key and forgets the token
```

Pairing: `key login` posts its name and a code to `POST /v1/pair`. Key brings a window forward
and asks *Allow “key on <Mac>” to use Key?* with **Read and Write**, **Read Only** and
**Don't Allow**, and a checkbox for every workspace (otherwise only that window's workspace).
Only then does Key issue a token, to that waiting request. Destructive actions are never
pre-approved by pairing; give a client that grant in Settings → Local API if you want it.

The token is kept in the macOS Keychain (service `org.key.cli`, account `default`, or the
`KEY_CLI_PROFILE` name). The default workspace and client name are in
`~/Library/Application Support/org.key.cli/<profile>.json`. To use a token made in Settings →
Local API → Add Client…: `pbpaste | key login --token-stdin`.

Finding Key: `--url`, then `KEY_API_URL`, then the connection file Key writes while its API
listens (`~/Library/Application Support/Key/plugins/org.key.api/connection.json`, or under
`KEY_USER_DATA`), then the port in that folder's `settings.json`, then 47616. When nothing
answers, `key` says whether Key is closed or its API is off; `--launch` opens Key in the
background and waits for the API.

Environment: `KEY_API_TOKEN` (a token instead of the Keychain, for agents and CI),
`KEY_WORKSPACE` (name or id), `KEY_API_URL`, `KEY_CLI_PROFILE`, `NO_COLOR`. Tests use
`KEY_CLI_TOKEN_FILE` and `KEY_CLI_CONFIG_DIR` instead of the Keychain and Application Support.

## Global options

| Option | |
|---|---|
| `--json` | Stable JSON on stdout (shapes below). Errors are JSON on stdout too. |
| `-q, --quiet` | Nothing but errors (on stderr). |
| `-w, --workspace <NAME\|ID>` | Workspace for this command. |
| `--url <URL>` | Local API address, such as `http://127.0.0.1:47616`. |
| `--launch` | Open Key in the background if it isn't running. |
| `-y, --yes` | Don't ask before destructive actions; only allowed when this client may run them without Key asking. |
| `--no-color` | No colour on a terminal. |

On a terminal, lists are aligned tables with colour; piped, they are tab-separated with no
header, so `cut -f1` gives ids.

## Library commands

```sh
key search sleep and memory                       # hybrid search, 20 results
key search "working memory" --author Baddeley --year 1990-2010 --type article -n 50
key search reconsolidation -c "Thesis/Chapter 1" -t to-read --passages
key search dreams --mode keyword --kind pdf

key add 10.1038/s41586-020-2649-2                 # DOI, doi.org link or doi:…
key add arXiv:1706.03762 https://arxiv.org/abs/2101.00001
key add 978-0-262-03384-8                         # ISBN (checksummed), looked up in Open Library
key add https://example.org/essay ~/Downloads/paper.pdf
key add 10.1000/xyz --collection Thesis --tags sleep,to-read
key add 10.1000/xyz --inbox                       # keep it in the Inbox
key add 10.1000/xyz --no-lookup                   # no metadata lookup; Key enriches later

key open 9f1c2e…                                  # by id: a source, note, canvas or record
key open walker sleep 2017 --read                 # best keyword match, in the reader
key read 9f1c2e… --pages 2-4                       # a source's text as Key read it, page by page
key read walker sleep 2017                         # by words; from the first page, as much as fits
key context                                        # Key's windows and the item each tab shows

key cite 9f1c… 2b7a… --style apa                  # bibliography as text
key cite 9f1c… 2b7a… --inline                     # one in-text citation: (Walker, 2017; …)
key cite 9f1c… -f html --copy                     # also to the clipboard
key cite 9f1c… -f bibtex | -f biblatex | -f ris | -f csl-json | -f key-link

key bib export --collection Thesis -f bibtex -o thesis.bib
key bib export --ids 9f1c…,2b7a… -f ris
key bib export -f csl-json > library.json         # the whole library
key bib export -f endnote-xml -o library.xml       # any format, read-only clients too

key collections                                   # tree
key collections create "Chapter 2" --parent Thesis
key collections add "Thesis/Chapter 2" 9f1c… 2b7a…
key collections remove "Chapter 2" 9f1c…

key tags
key tags create rem --parent sleep --color blue
key tags add to-read 9f1c… 2b7a…
key tags remove to-read 9f1c…

key notes                                         # standalone notes
key notes list --source 9f1c…
key notes show 4d2e…
key notes append 4d2e… "Follow up on the 2019 replication."
pbpaste | key notes append 4d2e… -
key notes new --title "Reading log" --source 9f1c… "First pass done."

key db                                            # your databases
key db query "Reading log" --where "Status=Done" --where "Pages>10" --sort Pages --desc
key db query "Reading log" --search hippocampus -n 200
key db add "Reading log" "Walker 2017" --set Pages=12 --set Status=Reading
```

Collections, databases and workspaces are named by id, name or (collections) path, case
insensitive. `--where` takes `column=value`, `column!=value`, `column~text` (contains),
`column>n`, `column<n`, and `column=` for empty. `key add` reports each item and goes on after
a failure; the exit code is then 1 (or 7 for a single failed lookup). `bib export` asks Key for
the text (`library.bibliography.exportText`, which writes nothing, so a read-only client may run
it) and writes the file itself.

`key watch` streams the workspace's events (Ctrl-C stops; it reconnects with `Last-Event-ID`):

```sh
key watch                         # 12:01:02  change  library.sources
key watch --filter note --json    # one JSON object per line
```

## Every action: `actions`, `describe`, `run`

The generic layer comes from the live catalogue (`GET /v1/actions`), so everything a client may
do in Key is reachable, including UI actions (open tabs, reveal highlights):

```sh
key actions                       # every action this client may run
key actions library.collection.*  # a namespace; or any text in names and titles
key actions --access destructive
key describe library.source.search
key run library.source.get --id 9f1c…
key run library.source.search --text sleep --limit 5 --filters '[{"field":"creator","value":"Walker"}]'
key run ui.tab.open --windowId 1 --target.section source --target.sourceId 9f1c…
key run library.collection.create --json '{"name":"Methods"}'
echo '{"text":"sleep"}' | key run library.source.search -
```

Parameters: `--name value`, `--name=value`, `--flag` / `--no-flag` for booleans, dotted names
for nested objects, commas or repeats for lists, JSON for objects and arrays, `null` where the
schema allows it. Values are typed by the action's schema. `workspaceId` is filled in. `key run`
validates against the schema before sending (type, required, unknown names with a suggestion,
enums, `oneOf` shapes, patterns, ranges) and exits 6 without calling Key when it fails.
Output: the action's result, raw JSON with `--json`, a string as is, otherwise pretty JSON.

Destructive actions (the register's `destructive` fact, `key actions --access destructive`)
follow B2's confirmation: Key asks in its own window unless the client's grant has
"Destructive actions without asking". When it does, `key` asks on the terminal instead, and
`--yes` skips that question; without that grant `--yes` is refused (exit 5), since it can't
answer for Key. Open/save dialogs and drag-out always ask in Key.

## Agents: MCP

```sh
key mcp                       # MCP over stdio, with this command line's token and workspace
key mcp --all-tools           # list every action as a tool, not the core set
key mcp --print-config        # {"mcpServers":{"key":{"command":"/…/key","args":["mcp"]}}}
```

By default the server lists a core set (reading a source by page, searching, highlights,
notes, tags, collections) and two tools for the rest of the catalogue: `key_find_actions`
finds any action by words and `key_run_action` runs it. Its MCP instructions tell the model
how to read and cite a source. `--all-tools` lists all of them instead.

`key mcp` relays newline-delimited JSON-RPC between stdio and Key's streamable HTTP endpoint
(`POST /mcp`), one HTTP request per message, so a tool waiting for approval doesn't block
others. Tools, annotations, results and errors are Key's own (docs/api/README.md, "MCP
availability"). Tool names are the action ids with `_` for `.` (`library_source_search`), and
`workspaceId` is optional: Key fills in the workspace `key mcp` serves (`--workspace`, or the
default chosen at login). It replaces the Node `key-mcp` launcher for people who have `key`;
that launcher still works for Node setups.

## JSON shapes

Every shape is golden-tested (`plugins/org.key.cli/crates/key-cli/tests/golden/json-*.json`).

| Command | Shape |
|---|---|
| `status` | `{cli:{version}, app:{running,url,source,name?,version?,api?}, auth:{paired,connected,tokenSource?,client?:{id,name,createdAt},grant?}, workspace:{id,name}\|null, workspaces:[{id,name}], error?}` |
| `login` | `{client:{id,name,createdAt}, grant, workspace, workspaces, tokenStore}` |
| `logout` | `{forgotToken, revoked}` |
| `workspaces` | `{default, workspaces:[{id,name,default}]}` |
| `search` | `{query, count, results:[{id,title,authors[],year,type,kind,venue,doi,score,passage:{text,page}\|null}]}` |
| `add` | `{added:[{input,id,title,state,existed}], failed:[{input,error}]}` |
| `open` | `{opened:{id,kind,title,windowId,read}}` (kind: source, note, canvas or record) |
| `cite` | `{format, style, ids, text, missing, copied}` |
| `bib export` | `{format, count, text\|path, collection}` |
| `collections` | `{collections:[{id,name,parentId,path}]}`; create `{collection}`; add/remove `{collection:{id,path},changed,present}` |
| `tags` | `{tags:[{name,count,parent}]}`; add/remove `{tag,changed,added}` |
| `notes` | `{notes:[{id,title,sourceId,createdAt,updatedAt}]}`; show `{note}`; append/new `{note:{…summary}}` |
| `db` | `{databases:[{id,title}]}`; query `{database,columns:[{id,name,type}],total,rows:[{id,cells:{<column name>:value}}]}`; add `{database,row:{id,cells},revision}` |
| `watch` | one line per event: `{id, event:"change"\|"action-result", data}` |
| `actions` | `{count, actions:[{name,title,description,access,target}]}` |
| `describe` | `{action:{name,title,description,access,target,mutates,destructive}, params, result, example}` |
| `run` | the action's result, unchanged |
| errors | `{error:{class,code,message,exitCode,hint?,details?}}` |

## Exit codes

| Code | Class | When |
|---|---|---|
| 0 | | Done. |
| 1 | `failure` | The action failed in Key (`execution_failed`), or something unexpected. |
| 2 | `usage` | The command line is wrong. |
| 3 | `not_running` | Key isn't running, its API is off, or nothing answers at the address. |
| 4 | `unauthorized` | Not paired, or Key no longer accepts the token. |
| 5 | `forbidden` | The grant refuses it (`scope_denied`), Key's question was declined, or `--yes` isn't allowed. |
| 6 | `validation` | Parameters don't match the schema (checked here or by Key). |
| 7 | `not_found` | No such action, source, note, collection, database or workspace (`unknown_action`, `not_found`); a lookup found nothing. |
| 8 | `conflict` | The target is closed or busy (`target_unavailable`), a pairing is already waiting, or a database changed meanwhile. |
| 130 | `interrupted` | Ctrl-C. |

## Tests

```sh
CARGO_TARGET_DIR=target cargo test --manifest-path plugins/org.key.cli/crates/key-cli/Cargo.toml   # unit + golden
UPDATE_GOLDEN=1 cargo test --manifest-path plugins/org.key.cli/crates/key-cli/Cargo.toml --test golden
# End to end against a real loopback API (from apps/key-office/apps/key; builds nothing):
KEY_API_SOCKET_TESTS=1 KEY_CLI_BIN=$PWD/../../../../target/debug/key \
  ../../node_modules/.bin/vitest run ../../../../plugins/org.key.cli/tests/cli.socket.test.ts
# KEY_CLI_SHOW=1 also prints what each command looks like on a terminal.
```
