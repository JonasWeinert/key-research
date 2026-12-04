//! `kernel.sync.conflicts` (sealed): one list of sync conflicts for every syncing plugin
//! (Zotero, EndNote, .bib files) and the person's choices on them.
//!
//! - A syncing plugin reports the conflicts its runs found, per workspace
//!   (`sync.conflicts.report`). A run reports a conflict once, so the list keeps those the
//!   person has not settled or dismissed yet; `replace` makes the list exactly the report.
//! - The person sees them in one place (`sync.conflicts.list`) and settles one
//!   (`sync.conflicts.resolve`) with one of the choices the conflict offers, or dismisses it.
//! - The owning plugin takes the settled choices before its next run
//!   (`sync.conflicts.take`) and applies them; taking clears them.
//!
//! Kept in `<data-dir>/sync-conflicts.json`, so choices made before a restart are not lost.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::PathBuf;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SyncConflict {
    /// Stable within the owner and workspace (Zotero: "<item key>/<value name>").
    pub id: String,
    pub title: String,
    pub what: String,
    pub detail: String,
    /// The choices the owner can apply ("zotero", "key"); empty when it can only be dismissed.
    pub choices: Vec<String>,
    /// Whatever the owner needs to apply a choice.
    pub data: Value,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settled {
    pub id: String,
    pub choice: String,
    pub data: Value,
    pub at: u64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
struct Shape {
    /// "<owner>\u{1f}<workspace>" → open conflicts.
    open: BTreeMap<String, Vec<SyncConflict>>,
    /// Same keys → settled choices the owner has not taken yet.
    settled: BTreeMap<String, Vec<Settled>>,
}

pub struct Conflicts {
    path: Option<PathBuf>,
    shape: Shape,
}

fn slot(owner: &str, workspace: &str) -> String {
    format!("{owner}\u{1f}{workspace}")
}

impl Conflicts {
    pub fn memory() -> Self {
        Conflicts { path: None, shape: Shape::default() }
    }

    pub fn open(path: PathBuf) -> Self {
        let shape = std::fs::read_to_string(&path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
        Conflicts { path: Some(path), shape }
    }

    fn save(&self) -> Result<(), String> {
        let Some(path) = &self.path else { return Ok(()) };
        let text = serde_json::to_string(&self.shape).map_err(|e| e.to_string())?;
        crate::secrets::write_private(path, text.as_bytes()).map_err(|_| "Could not save the sync conflicts".to_string())
    }

    /// Adds what `owner` found in `workspace` (a known id is updated); with `replace` the list
    /// becomes exactly these. A conflict already settled (waiting to be taken) is not listed
    /// again. Answers how many are open.
    pub fn report(&mut self, owner: &str, workspace: &str, conflicts: Vec<SyncConflict>, replace: bool) -> Result<usize, String> {
        let key = slot(owner, workspace);
        let settled: Vec<String> = self.shape.settled.get(&key).into_iter().flatten().map(|s| s.id.clone()).collect();
        let mut open: Vec<SyncConflict> = if replace { Vec::new() } else { self.shape.open.get(&key).cloned().unwrap_or_default() };
        for conflict in conflicts.into_iter().filter(|c| !c.id.is_empty() && !settled.contains(&c.id)) {
            match open.iter_mut().find(|c| c.id == conflict.id) {
                Some(known) => *known = conflict,
                None => open.push(conflict),
            }
        }
        let count = open.len();
        if open.is_empty() {
            self.shape.open.remove(&key);
        } else {
            self.shape.open.insert(key, open);
        }
        self.save()?;
        Ok(count)
    }

    /// Open conflicts, of one workspace or all, with their owner and workspace.
    pub fn list(&self, workspace: Option<&str>) -> Vec<Value> {
        let mut out = Vec::new();
        for (key, conflicts) in &self.shape.open {
            let (owner, ws) = key.split_once('\u{1f}').unwrap_or((key, ""));
            if workspace.is_some_and(|w| w != ws) {
                continue;
            }
            for c in conflicts {
                let mut v = serde_json::to_value(c).unwrap_or(Value::Null);
                v["owner"] = Value::from(owner);
                v["workspaceId"] = Value::from(ws);
                out.push(v);
            }
        }
        out
    }

    /// The person settles one conflict: it leaves the open list and waits for its owner.
    /// "dismiss" only removes it.
    pub fn resolve(&mut self, owner: &str, workspace: &str, id: &str, choice: &str, now: u64) -> Result<(), String> {
        let key = slot(owner, workspace);
        let open = self.shape.open.get_mut(&key).ok_or("No such conflict")?;
        let at = open.iter().position(|c| c.id == id).ok_or("No such conflict")?;
        if choice != "dismiss" && !open[at].choices.iter().any(|c| c == choice) {
            return Err(format!("“{choice}” is not one of this conflict's choices"));
        }
        let conflict = open.remove(at);
        if open.is_empty() {
            self.shape.open.remove(&key);
        }
        if choice != "dismiss" {
            self.shape.settled.entry(key).or_default().push(Settled { id: conflict.id, choice: choice.to_string(), data: conflict.data, at: now });
        }
        self.save()
    }

    /// The settled choices `owner` has to apply in `workspace`; taking them clears them.
    pub fn take(&mut self, owner: &str, workspace: &str) -> Result<Vec<Settled>, String> {
        let taken = self.shape.settled.remove(&slot(owner, workspace)).unwrap_or_default();
        if !taken.is_empty() {
            self.save()?;
        }
        Ok(taken)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn conflict(id: &str) -> SyncConflict {
        SyncConflict { id: id.into(), title: "A paper".into(), what: "title".into(), detail: "Kept Key's".into(), choices: vec!["zotero".into(), "key".into()], data: json!({"key": "ITEM1", "name": "f:title"}) }
    }

    #[test]
    fn reported_conflicts_are_listed_settled_and_taken_once_across_restarts() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sync-conflicts.json");
        let mut c = Conflicts::open(path.clone());
        assert_eq!(c.report("org.key.zotero", "w1", vec![conflict("ITEM1/f:title")], false).unwrap(), 1);
        // A later run's report adds to the list.
        assert_eq!(c.report("org.key.zotero", "w1", vec![conflict("ITEM2/f:date")], false).unwrap(), 2);
        c.report("org.key.endnote", "w2", vec![conflict("7/title")], false).unwrap();
        assert_eq!(c.list(Some("w1")).len(), 2);
        assert_eq!(c.list(None).len(), 3);
        assert!(c.resolve("org.key.zotero", "w1", "ITEM1/f:title", "merge", 1).is_err());
        c.resolve("org.key.zotero", "w1", "ITEM1/f:title", "zotero", 1).unwrap();
        c.resolve("org.key.zotero", "w1", "ITEM2/f:date", "dismiss", 1).unwrap();
        // A report before the owner took the choice does not bring it back.
        c.report("org.key.zotero", "w1", vec![conflict("ITEM1/f:title")], false).unwrap();
        assert!(c.list(Some("w1")).is_empty());
        let mut again = Conflicts::open(path);
        let taken = again.take("org.key.zotero", "w1").unwrap();
        assert_eq!((taken.len(), taken[0].choice.as_str(), taken[0].data["name"].as_str()), (1, "zotero", Some("f:title")));
        assert!(again.take("org.key.zotero", "w1").unwrap().is_empty());
        assert_eq!(again.list(None)[0]["owner"], "org.key.endnote");
        assert_eq!(again.report("org.key.endnote", "w2", Vec::new(), true).unwrap(), 0);
    }
}
