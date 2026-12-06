// User databases: schemas and rows in the library store.
use crate::{ItemRef, JournalEntry, Result, Store, e, new_id, now_ms};
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json};
use std::cmp::Ordering;
use std::collections::HashSet;
mod column_types;
mod relations;
mod paging;
mod cell_refs;
mod auto_add;
mod person_cells;
pub use person_cells::{PersonCellState, mask_person_cells, person_cell_agreed, person_cell_required, person_cell_state, person_entries, set_person_entry};
pub use auto_add::*;
pub use cell_refs::CellRefs;
pub use paging::RELATION_PREVIEW;
mod rollup;
mod row_formula;
mod schema;
mod store;
mod tasks;
mod types;
mod templates;
pub use templates::{Template, TemplateRow, Templates};
pub use types::{SharedType, TypeField, Types};
pub use tasks::{Task, TaskFilter, Tasks, declaration as task_declaration};
mod tree;
mod views;
pub use column_types::*;
pub use rollup::{RollupTarget, aggregate_rollup};
pub use row_formula::{RowFormulaCache, RowFormulaPlan, RowFormulaPreview, SubjectFormulaFields};
pub use schema::*;
pub use store::*;
pub use tree::{TreeRow, tree_index};
use store::{ROW, row};
pub use views::*;
#[cfg(test)]
mod tests;
#[cfg(test)]
mod link_tests;
#[cfg(test)]
mod person_tests;
#[cfg(test)]
mod plugin_column_tests;
#[cfg(test)]
mod plugin_field_tests;
