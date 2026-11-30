//! The portable action contract. Data operations adapt existing host commands, preserving
//! their transactions, events and worker wakeups. No renderer state or transport lives here.
mod register;
pub use register::{
    ALIASES, DEPRECATED_SINCE, DESTRUCTIVE, PARAMETER_MAPPED, RegisterTable, is_destructive,
    register_table, resolve_alias,
};
pub mod analysis;
// Item 15: canvases, source details and reviews.
pub mod canvases;
mod contract;
pub mod find;
pub mod inbox;
pub mod reviews;
pub mod source_details;
pub use contract::*;
pub mod control;
pub mod databases;
mod desktop;
pub mod documents;
pub mod entities;
// Item 13: files, terminal, media, import and citations.
pub mod biblio;
pub mod cite;
pub mod export;
pub mod files;
pub mod fill_cells;
pub mod fill_recipes;
pub mod fill_runs;
pub mod folders;
pub mod formulas;
pub mod hygiene;
pub mod library;
pub mod links;
pub mod lookups;
pub mod main_fill;
pub mod main_workspace;
pub mod managers;
pub mod media;
pub mod mutations;
pub mod notes;
pub mod projects;
pub mod properties;
pub mod property_fill;
pub mod queries;
pub mod reading;
pub mod records;
pub mod settings;
pub mod tags;
pub use desktop::{PreparedCall, WorkspaceId, desktop_catalogue, desktop_routes, prepare};
pub use main_workspace::{main_catalogue, prepare_main};
