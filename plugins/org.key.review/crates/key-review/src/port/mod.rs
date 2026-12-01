//! The review engine's features (screening rules, pilots, assignment, duplicates, full texts,
//! library links, reporting, conduct checks, citation chasing, AI suggestions and their audit,
//! extraction pilots, exports and interop), ported onto review v2: they compute from the
//! review's state, which `store` projects from the spec, the records database and the journal,
//! and their writes go back to those (bridge.rs). docs/program/review-v2-parity.md maps every
//! action.
pub mod actions;
pub mod ai;
pub mod ai_audit;
pub mod bridge;
pub mod certainty;
pub mod chasing;
pub mod checklist;
pub mod conduct;
pub mod derive;
pub mod events;
pub mod export;
pub mod grade;
pub mod grade_db;
pub mod form_db;
pub mod rob_db;
pub mod host;
pub mod import;
pub mod interop;
pub mod journal;
pub mod library_sync;
pub mod logic;
pub mod migrate;
pub mod model;
pub mod ops;
pub mod prisma;
pub mod protocol_doc;
pub mod records;
pub mod report_text;
pub mod reporting;
pub mod reporting_hooks;
pub mod revman;
pub mod rob;
pub mod rscript;
pub mod rules;
pub mod search_report;
pub mod selection;
pub mod store;
pub mod synthesis;
pub mod templates;
pub mod views;
pub mod xpilot;

pub use ops::{Library, NoLibrary};
pub use store::Reviews;

#[cfg(test)]
mod tests;
#[cfg(test)]
mod tests_certainty;
#[cfg(test)]
mod tests_interop;
#[cfg(test)]
mod tests_library_sync;
#[cfg(test)]
mod tests_records;
#[cfg(test)]
mod tests_reporting;
#[cfg(test)]
mod tests_std_b;
#[cfg(test)]
mod tests_v2;
