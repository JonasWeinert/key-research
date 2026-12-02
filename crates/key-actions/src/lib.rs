//! The portable action contract. Data operations adapt existing host commands, preserving
//! their transactions, events and worker wakeups. No renderer state or transport lives here.
mod register;
pub use register::{
    ALIASES, DEPRECATED_SINCE, DESTRUCTIVE, PARAMETER_MAPPED, RegisterTable, is_destructive, register_table,
    resolve_alias,
};
pub mod find;
mod contract;
pub use contract::*;
pub mod control;
mod desktop;
pub mod documents;
pub mod databases;
pub mod entities;
// Item 13: files, terminal, media, import and citations.
pub mod files;
pub mod folders;
pub mod media;
pub mod managers;
pub mod library;
pub mod links;
pub mod main_workspace;
pub mod models;
pub mod projects;
pub mod property_fill;
// K2: plugin data (plugins.md §2.8).
pub mod plugin_data;
pub mod records;
pub mod scheduler;
pub mod settings;
pub use desktop::{PreparedCall, WorkspaceId, desktop_catalogue, desktop_routes, prepare, prepare_as};
pub use main_workspace::{main_catalogue, prepare_main};
