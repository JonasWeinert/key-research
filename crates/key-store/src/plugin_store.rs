// What a plugin package (plugins/org.key.*, docs/architecture/plugin-packages.md §3 "Data")
// reaches of the workspace store beyond its public API, for a feature whose own tables live in
// the store's database and whose edits change sources: the store's writer and readers, journaled
// edits (one undo step), writing a source's fields as the store does (choices and search kept in
// step), reading a source row, and formulas. Nothing here names a plugin; a package creates its
// own tables (`ensure_schema` on `writer()`) and keeps them when it is turned off.
use crate::{Result, Source, Store};
use rusqlite::{Connection, Row};
use serde_json::{Map, Value as Json};

pub use crate::journal::{JournalEntry, Recorder};
pub use crate::priority::Guard;

impl Store {
    /// The workspace's one writer (a user's edit goes before background work).
    pub fn writer(&self) -> Result<Guard<'_, Connection>> {
        self.db()
    }

    /// A read-only connection (never waits behind the writer).
    pub fn reader(&self) -> Result<Guard<'_, Connection>> {
        self.read()
    }

    /// Runs `op` in one transaction and journals what it changed, as one undo step. `ids` are
    /// the sources it changes; `Recorder::watch_in` adds rows of other journaled tables.
    pub fn journaled_edit<T>(&self, kind: &str, label: &str, ids: &[String], op: impl FnOnce(&Connection, &mut Recorder) -> Result<T>) -> Result<(T, Option<JournalEntry>)> {
        self.journaled(kind, label, ids, op)
    }
}

/// The source `id` stands for on this connection: itself, or the one it was merged into.
pub fn resolve_source(db: &Connection, id: &str) -> Result<String> {
    crate::journal::resolve_source(db, id)
}

/// A database error as the store reports it.
pub fn error<E: std::fmt::Display>(error: E) -> String {
    crate::e(error)
}

/// Writes fields of a source row (`properties` merge), then its select choices and search row,
/// as the store's own edits do.
pub fn write_source(db: &Connection, id: &str, patch: &Map<String, Json>, now: i64) -> Result<()> {
    crate::patch_source_row(db, id, patch, now)?;
    crate::properties::sync_choices(db, id)?;
    crate::refresh_fts(db, id)
}

/// One source row, as the store reads it.
pub fn source(db: &Connection, id: &str) -> Result<Option<Source>> {
    use rusqlite::OptionalExtension;
    db.query_row(&format!("{} WHERE s.id = ?", crate::select_sources()), [id], |r: &Row| crate::read_source(r)).optional().map_err(crate::e)
}

/// A formula's value on one source.
pub fn evaluate_formula(db: &Connection, id: &str, formula: &str) -> std::result::Result<crate::formula::Value, crate::formula::FormulaError> {
    crate::formula::evaluate_on(db, id, formula)
}

/// Whether a formula parses (the problem in plain language if not).
pub fn check_formula(formula: &str) -> std::result::Result<(), crate::formula::FormulaError> {
    crate::formula::parse(formula).map(|_| ())
}

/// A date as formulas read it, in days since 1970.
pub fn parse_date(text: &str) -> Option<i64> {
    crate::formula::parse_date(text)
}
