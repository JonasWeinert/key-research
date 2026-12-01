//! `key`, Key's command-line tool, over the local API (docs/api/README.md, docs/cli.md).
//! The generic layer (`actions`, `describe`, `run`) comes from the live catalogue, so every
//! action Key has is reachable; the hand-made commands call catalogue actions too.

// Errors carry a message, hint and details; boxing them would buy nothing in a CLI.
#![allow(clippy::result_large_err)]

pub mod api;
pub mod cli;
pub mod commands;
pub mod connection;
pub mod error;
pub mod http;
pub mod output;
pub mod schema;
pub mod store;

use api::{Client, Session, Spec};
use clap::Parser;
use cli::{Cli, Global};
use error::{Class, CliError, Result};
use output::{Mode, Output, Style};
use serde_json::{Map, Value};
use std::io::{IsTerminal, Write};

/// One command's state: options, output, and the connection, made when first needed.
pub struct Ctx {
    pub global: Global,
    pub out: Output,
    client: Option<Client>,
    session: Option<Session>,
    workspace: Option<String>,
    catalogue: Option<Vec<Spec>>,
}

impl Ctx {
    pub fn new(global: Global) -> Ctx {
        let out = Output::new(global.json, global.quiet, global.no_color);
        Ctx {
            global,
            out,
            client: None,
            session: None,
            workspace: None,
            catalogue: None,
        }
    }

    pub fn client(&mut self) -> Result<&Client> {
        if self.client.is_none() {
            self.client = Some(Client::connect(
                self.global.url.as_deref(),
                self.global.launch,
                !self.out.human(),
            )?);
        }
        Ok(self.client.as_ref().unwrap())
    }

    pub fn session(&mut self) -> Result<&Session> {
        if self.session.is_none() {
            let session = self.client()?.session()?;
            self.session = Some(session);
        }
        Ok(self.session.as_ref().unwrap())
    }

    /// The workspace for this command: `--workspace`/KEY_WORKSPACE (name or id), the default
    /// chosen at login, or the only workspace the client may use.
    pub fn workspace(&mut self) -> Result<String> {
        if let Some(id) = &self.workspace {
            return Ok(id.clone());
        }
        let wanted = self.global.workspace.clone().or_else(|| {
            std::env::var("KEY_WORKSPACE")
                .ok()
                .filter(|w| !w.trim().is_empty())
        });
        let id = match wanted {
            Some(wanted) => {
                let session = self.session()?;
                find_workspace(session, &wanted)?.id.clone()
            }
            None => match store::Config::load().workspace_id {
                Some(id) => id,
                None => {
                    let session = self.session()?;
                    match session.workspaces.as_slice() {
                        [only] => only.id.clone(),
                        [] => {
                            return Err(CliError::new(
                                Class::Forbidden,
                                "no_workspace",
                                "This client may use no workspace",
                            )
                            .hint("Change its grants in Key Settings → Local API."));
                        }
                        list => {
                            let names: Vec<String> = list.iter().map(|w| w.name.clone()).collect();
                            return Err(CliError::usage(format!("Choose a workspace: {}", names.join(", "))).hint("Pass --workspace <name>, or set a default with `key workspaces use <name>`."));
                        }
                    }
                }
            },
        };
        self.workspace = Some(id.clone());
        Ok(id)
    }

    pub fn catalogue(&mut self) -> Result<&[Spec]> {
        if self.catalogue.is_none() {
            let workspace = self.workspace()?;
            let catalogue = self.client()?.catalogue(&workspace)?;
            self.catalogue = Some(catalogue);
        }
        Ok(self.catalogue.as_deref().unwrap())
    }

    pub fn spec(&mut self, name: &str) -> Result<Spec> {
        let catalogue = self.catalogue()?;
        if let Some(spec) = catalogue.iter().find(|s| s.name == name) {
            return Ok(spec.clone());
        }
        let names: Vec<&str> = catalogue.iter().map(|s| s.name.as_str()).collect();
        let mut error = CliError::not_found(
            "unknown_action",
            format!("No action `{name}` for this client"),
        );
        error.hint = Some(match schema::closest(name, &names) {
            Some(near) => format!("Did you mean `{near}`? `key actions` lists them all."),
            None => "`key actions` lists the actions this client may run.".into(),
        });
        Err(error)
    }

    /// Calls an action for a hand-made command. `workspaceId` is added to the parameters.
    pub fn call(&mut self, name: &str, params: Value) -> Result<Value> {
        let workspace = self.workspace()?;
        let mut params = match params {
            Value::Object(map) => map,
            _ => Map::new(),
        };
        params.insert("workspaceId".into(), Value::String(workspace.clone()));
        self.client()?
            .call(&workspace, name, &Value::Object(params))
    }

    /// Calls an action whose schema has no workspaceId (ui.context and the like).
    pub fn call_bare(&mut self, name: &str, params: Value) -> Result<Value> {
        let workspace = self.workspace()?;
        self.client()?.call(&workspace, name, &params)
    }

    /// The full path for `key run`: validate against the schema, follow the confirmation rules
    /// for destructive actions, then call.
    pub fn invoke(&mut self, spec: &Spec, params: Value) -> Result<Value> {
        let issues = schema::validate(&spec.params, &params);
        if !issues.is_empty() {
            return Err(schema::into_error(&spec.name, issues));
        }
        self.confirm(spec)?;
        let workspace = match params.get("workspaceId").and_then(Value::as_str) {
            Some(id) => id.to_string(),
            None => self.workspace()?,
        };
        let asks_in_key =
            spec.always_asks() || (spec.destructive && !self.session()?.preapproved_destructive());
        if asks_in_key {
            self.out.note(format!(
                "{} Allow “{}” in Key to continue…",
                self.out.paint(Style::Yellow, "!"),
                spec.title
            ));
        }
        self.client()?.call(&workspace, &spec.name, &params)
    }

    /// Destructive actions: Key asks unless the grant pre-approves them. When it does, the CLI
    /// asks here instead, and `--yes` skips that question. `--yes` can't stand in for Key's own
    /// question, so it is refused when the grant lacks pre-approval.
    pub fn confirm(&mut self, spec: &Spec) -> Result<()> {
        if !spec.destructive && !spec.always_asks() {
            return Ok(());
        }
        let preapproved = !spec.always_asks() && self.session()?.preapproved_destructive();
        if !preapproved {
            if self.global.yes {
                return Err(CliError::new(Class::Forbidden, "yes_not_allowed", format!("--yes can't approve {}: Key asks for it", spec.name))
                    .hint("Allow it in Key when it asks, or give this client \"Destructive actions without asking\" in Settings → Local API."));
            }
            return Ok(());
        }
        if self.global.yes {
            return Ok(());
        }
        if !std::io::stderr().is_terminal() || !self.out.human() {
            return Err(CliError::new(
                Class::Forbidden,
                "confirmation_required",
                format!(
                    "{} is destructive; pass --yes to run it without a terminal",
                    spec.name
                ),
            ));
        }
        if ask_yes_no(&format!(
            "{} {} ({}). Continue?",
            self.out.paint(Style::Yellow, "!"),
            spec.title,
            spec.name
        )) {
            Ok(())
        } else {
            Err(CliError::new(Class::Forbidden, "declined", "Not run"))
        }
    }
}

pub fn find_workspace<'a>(session: &'a Session, wanted: &str) -> Result<&'a api::Workspace> {
    if let Some(found) = session.workspaces.iter().find(|w| w.id == wanted) {
        return Ok(found);
    }
    let matches: Vec<&api::Workspace> = session
        .workspaces
        .iter()
        .filter(|w| w.name.eq_ignore_ascii_case(wanted))
        .collect();
    match matches.as_slice() {
        [one] => Ok(one),
        [] => {
            let names: Vec<&str> = session.workspaces.iter().map(|w| w.name.as_str()).collect();
            Err(CliError::not_found(
                "unknown_workspace",
                format!("No workspace `{wanted}` for this client"),
            )
            .hint(if names.is_empty() {
                "This client may use no workspace.".to_string()
            } else {
                format!("Workspaces: {}", names.join(", "))
            }))
        }
        _ => Err(CliError::usage(format!(
            "Several workspaces are called `{wanted}`; use its id (`key workspaces`)"
        ))),
    }
}

/// Asks on the terminal (via /dev/tty, so piped stdin still works).
pub fn ask_yes_no(question: &str) -> bool {
    use std::io::BufRead;
    eprint!("{question} [y/N] ");
    let _ = std::io::stderr().flush();
    let Ok(tty) = std::fs::File::open("/dev/tty") else {
        return false;
    };
    let mut line = String::new();
    let _ = std::io::BufReader::new(tty).read_line(&mut line);
    matches!(line.trim().to_ascii_lowercase().as_str(), "y" | "yes")
}

/// Reads all of stdin as text.
pub fn read_stdin() -> Result<String> {
    use std::io::Read;
    let mut text = String::new();
    std::io::stdin().read_to_string(&mut text)?;
    Ok(text)
}

pub fn report(out: &Output, error: &CliError) {
    if error.code == "reported" {
        return;
    }
    if out.mode == Mode::Json {
        println!("{}", output::json_text(&error.to_json(), out.tty));
        return;
    }
    let color = out.color || (std::io::stderr().is_terminal() && !out.global_no_color());
    let paint = |code: &str, text: &str| {
        if color {
            format!("\x1b[{code}m{text}\x1b[0m")
        } else {
            text.to_string()
        }
    };
    eprintln!("{} {}", paint("1;31", "error:"), error.message);
    if let Some(hint) = &error.hint {
        eprintln!("{} {}", paint("2", "hint:"), hint);
    }
}

impl Output {
    fn global_no_color(&self) -> bool {
        std::env::var_os("NO_COLOR").is_some()
    }
}

/// Runs the command line and returns the exit code.
pub fn main_with(args: Vec<String>) -> u8 {
    let wants_json = args.iter().any(|a| a == "--json");
    let parsed = match Cli::try_parse_from(&args) {
        Ok(parsed) => parsed,
        Err(error) => {
            use clap::error::ErrorKind;
            if matches!(
                error.kind(),
                ErrorKind::DisplayHelp
                    | ErrorKind::DisplayVersion
                    | ErrorKind::DisplayHelpOnMissingArgumentOrSubcommand
            ) {
                let _ = error.print();
                return if error.kind() == ErrorKind::DisplayHelpOnMissingArgumentOrSubcommand {
                    2
                } else {
                    0
                };
            }
            if wants_json {
                let message = error.kind().to_string();
                let detail = error.to_string();
                let cli_error = CliError::usage(
                    detail
                        .lines()
                        .next()
                        .unwrap_or(&message)
                        .trim_start_matches("error: ")
                        .to_string(),
                );
                println!("{}", output::json_text(&cli_error.to_json(), false));
            } else {
                let _ = error.print();
            }
            return 2;
        }
    };
    let mut ctx = Ctx::new(parsed.global.clone());
    match commands::dispatch(&mut ctx, parsed.command) {
        Ok(()) => 0,
        Err(error) => {
            report(&ctx.out, &error);
            error.exit_code()
        }
    }
}
