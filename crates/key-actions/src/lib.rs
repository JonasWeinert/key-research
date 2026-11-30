//! The portable action contract. Data operations adapt existing host commands, preserving
//! their transactions, events and worker wakeups. No renderer state or transport lives here.
mod register;
pub use register::{
    ALIASES, DEPRECATED_SINCE, DESTRUCTIVE, PARAMETER_MAPPED, RegisterTable, is_destructive, register_table,
    resolve_alias,
};
pub mod analysis;
// Item 15: canvases, source details and reviews.
pub mod canvases;
pub mod reviews;
pub mod source_details;
pub mod inbox;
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
pub mod export;
pub mod media;
pub mod biblio;
pub mod cite;
pub mod managers;
pub mod fill_cells;
pub mod fill_recipes;
pub mod fill_runs;
pub mod formulas;
pub mod hygiene;
pub mod library;
pub mod links;
pub mod lookups;
pub mod main_fill;
pub mod main_workspace;
pub mod mutations;
pub mod notes;
pub mod projects;
pub mod properties;
pub mod property_fill;
pub mod queries;
pub mod reading;
pub mod records;
pub mod scheduler;
pub mod settings;
pub mod tags;
pub use desktop::{PreparedCall, WorkspaceId, desktop_catalogue, desktop_routes, prepare};
pub use main_workspace::{main_catalogue, prepare_main};
