//! The commands. Each hand-made command calls catalogue actions through `Ctx::call`.

pub mod completion;
pub mod db;
pub mod generic;
pub mod library;
pub mod mcp;
pub mod session;
pub mod watch;

use crate::Ctx;
use crate::cli::Command;
use crate::error::Result;

pub fn dispatch(ctx: &mut Ctx, command: Command) -> Result<()> {
    match command {
        Command::Login(args) => session::login(ctx, args),
        Command::Logout(args) => session::logout(ctx, args),
        Command::Status => session::status(ctx),
        Command::Workspaces { command } => session::workspaces(ctx, command),
        Command::Search(args) => library::search(ctx, args),
        Command::Add(args) => library::add(ctx, args),
        Command::Open(args) => library::open(ctx, args),
        Command::Read(args) => library::read(ctx, args),
        Command::Context => library::context(ctx),
        Command::Cite(args) => library::cite(ctx, args),
        Command::Bib { command } => library::bib(ctx, command),
        Command::Collections { command } => library::collections(ctx, command),
        Command::Tags { command } => library::tags(ctx, command),
        Command::Notes { command } => library::notes(ctx, command),
        Command::Db { command } => db::db(ctx, command),
        Command::Watch(args) => watch::watch(ctx, args),
        Command::Actions(args) => generic::actions(ctx, args),
        Command::Describe { action } => generic::describe(ctx, &action),
        Command::Run(args) => generic::run(ctx, args),
        Command::Completion { shell } => completion::completion(ctx, shell),
        Command::Mcp(args) => mcp::mcp(ctx, args),
    }
}
