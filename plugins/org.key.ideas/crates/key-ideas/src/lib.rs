//! org.key.ideas (roadmap I1): ideas, notes that gather highlights from one source or several.
//!
//! An idea is a note with `fields.kind` "idea" (`key_store::ideas`). Promoting highlights to it
//! quotes each one in its body as the note editor writes a quote from a highlight
//! (```quote source=… page=… color=… highlight=…), so the note links to `source#highlight:<id>`
//! like any note quoting a highlight: backlinks, the highlight's uses and the reader's "promoted"
//! mark all read those links.
//!
//! - `ideas.promote {annotationIds, title?}`: a new idea quoting them.
//! - `ideas.attach {ideaId, annotationIds}`: more highlights quoted in an idea (each once).
//! - `ideas.list`: the ideas, newest first, with how many highlights and sources each gathers.
//! - `ideas.promoted {sourceId}`: which of a source's highlights went to which idea.
//!
//! The note is saved and its links recorded at once; the host's `library.indexer` seam
//! (`indexNote`) makes it searchable, as org.key.notes does. Turned off, its actions are refused
//! and ideas stay notes.
use key_plugin::{Host, Instance, Service, Store, arg};
use key_store::annotations::{Found, Query};
use key_store::ideas::IDEA_KIND;
use serde_json::{Map, Value as Json, json};
use std::sync::Arc;

key_plugin::register! {
    id: "org.key.ideas",
    manifest: "../../../manifest.json",
    commands: ["ideas_"],
    start: Ideas::start,
    actions: {
        "ideas.promote" => "ideas_promote",
        "ideas.attach" => "ideas_attach",
        "ideas.list" => "ideas_list",
        "ideas.promoted" => "ideas_promoted",
    },
}

/// At most this many highlights in one promotion.
const MOST: usize = 500;
/// A title made from a quote is cut at about this many characters.
const TITLE_CHARS: usize = 60;

/// The plugin in one workspace host.
pub struct Ideas {
    store: Store,
    indexer: Option<Service>,
}

/// A fence attribute as the note editor writes it (fences.ts `quoteAttr`).
fn attr(value: &str) -> String {
    format!(
        "\"{}\"",
        value
            .replace('\\', "\\\\")
            .replace('"', "\\\"")
            .replace('\n', " ")
    )
}

/// One highlight as a quote block, or `None` when it has no words to quote.
pub fn quote_block(found: &Found) -> Option<String> {
    let a = &found.annotation;
    let words = [a["text"].as_str(), a["comment"].as_str()]
        .into_iter()
        .flatten()
        .map(str::trim)
        .find(|t| !t.is_empty())?;
    let id = a["id"].as_str()?;
    let longest = words.split(|c| c != '`').map(str::len).max().unwrap_or(0);
    let fence = "`".repeat((longest + 1).max(3));
    let mut info = format!("source={}", attr(&found.source_id));
    if let Some(page) = found.page {
        info.push_str(&format!(" page={}", attr(&page.to_string())));
    }
    if let Some(color) = a["color"].as_str().filter(|c| !c.is_empty()) {
        info.push_str(&format!(" color={}", attr(color)));
    }
    info.push_str(&format!(" highlight={}", attr(id)));
    Some(format!("{fence}quote {info}\n{words}\n{fence}"))
}

/// A title from the first quote: its first words, cut at a word.
fn title_from(found: &[Found]) -> String {
    let words = found
        .iter()
        .find_map(|f| {
            f.annotation["text"]
                .as_str()
                .map(str::trim)
                .filter(|t| !t.is_empty())
        })
        .unwrap_or("New idea");
    let flat = words.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() <= TITLE_CHARS {
        return flat;
    }
    let cut: String = flat.chars().take(TITLE_CHARS).collect();
    format!(
        "{}…",
        cut.rsplit_once(' ')
            .map_or(cut.as_str(), |(head, _)| head)
            .trim_end_matches([',', ';', ':', '.'])
    )
}

impl Ideas {
    pub fn new(store: Store, indexer: Option<Service>) -> Self {
        Self { store, indexer }
    }

    pub fn start(host: &Host) -> Result<Arc<dyn Instance>, String> {
        Ok(Arc::new(Self::new(
            host.store.clone(),
            host.service("library.indexer"),
        )))
    }

    /// The annotations `ids` names, in the order given.
    fn annotations(&self, ids: &[String]) -> Result<Vec<Found>, String> {
        if ids.is_empty() {
            return Err("Choose highlights to promote".into());
        }
        if ids.len() > MOST {
            return Err(format!("At most {MOST} highlights at once"));
        }
        let page = self.store.query_annotations(&Query {
            ids: ids.to_vec(),
            limit: Some(MOST as u32),
            ..Query::default()
        })?;
        let mut found = page.items;
        found.sort_by_key(|f| {
            ids.iter()
                .position(|id| f.annotation["id"].as_str() == Some(id.as_str()))
        });
        if found.is_empty() {
            return Err("Those highlights are gone".into());
        }
        Ok(found)
    }

    /// Saves the idea's body (and title), marks it an idea, records its links and indexes it.
    fn save(&self, id: Option<&str>, title: &str, body: &str) -> Result<key_store::Note, String> {
        let note = self.store.save_note(id, None, title, body, None)?;
        let mut fields = Map::new();
        fields.insert("kind".into(), json!(IDEA_KIND));
        let mut patch = Map::new();
        patch.insert("fields".into(), Json::Object(fields));
        let note = self.store.update_note_meta(&note.id, &patch)?;
        self.store.replace_note_links(
            &note.id,
            note.updated_at,
            &key_store::note_links::note_links(&note.id, &note.body),
        )?;
        if let Some(indexer) = &self.indexer
            && let Err(error) = indexer("indexNote", &json!({"id": note.id}))
        {
            eprintln!("Key idea indexing for {}: {}", note.id, error.message);
        }
        Ok(note)
    }

    /// `ideas.promote`: a new idea quoting the highlights.
    pub fn promote(&self, ids: &[String], title: Option<&str>) -> Result<Json, String> {
        let found = self.annotations(ids)?;
        let blocks: Vec<String> = found.iter().filter_map(quote_block).collect();
        if blocks.is_empty() {
            return Err("Those highlights have no words to quote".into());
        }
        let title = title
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .map(String::from)
            .unwrap_or_else(|| title_from(&found));
        let note = self.save(None, &title, &blocks.join("\n\n"))?;
        Ok(
            json!({ "id": note.id, "title": key_store::note_title(&note.title, &note.body), "added": blocks.len() }),
        )
    }

    /// `ideas.attach`: the highlights quoted at the end of an idea, those it does not quote yet.
    pub fn attach(&self, idea: &str, ids: &[String]) -> Result<Json, String> {
        let note = self.store.note(idea)?.ok_or("That idea is gone")?;
        let found = self.annotations(ids)?;
        let quoted = |f: &Found| {
            f.annotation["id"]
                .as_str()
                .is_some_and(|id| note.body.contains(&format!("highlight={}", attr(id))))
        };
        let blocks: Vec<String> = found
            .iter()
            .filter(|f| !quoted(f))
            .filter_map(quote_block)
            .collect();
        if blocks.is_empty() {
            return Ok(
                json!({ "id": note.id, "title": key_store::note_title(&note.title, &note.body), "added": 0 }),
            );
        }
        let body = if note.body.trim().is_empty() {
            blocks.join("\n\n")
        } else {
            format!("{}\n\n{}", note.body.trim_end(), blocks.join("\n\n"))
        };
        let note = self.save(Some(&note.id), &note.title, &body)?;
        Ok(
            json!({ "id": note.id, "title": key_store::note_title(&note.title, &note.body), "added": blocks.len() }),
        )
    }
}

fn json<T: serde::Serialize>(value: Result<T, String>) -> Result<Json, String> {
    value.and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

impl Instance for Ideas {
    fn dispatch(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        Some(match command {
            "ideas_promote" => (|| {
                self.promote(
                    &arg::<Vec<String>>(args, "annotationIds")?,
                    arg::<Option<String>>(args, "title")?.as_deref(),
                )
            })(),
            "ideas_attach" => (|| {
                self.attach(
                    &arg::<String>(args, "ideaId")?,
                    &arg::<Vec<String>>(args, "annotationIds")?,
                )
            })(),
            "ideas_list" => json(self.store.ideas()),
            "ideas_promoted" => json(
                arg::<String>(args, "sourceId").and_then(|id| self.store.promoted_highlights(&id)),
            ),
            _ => return None,
        })
    }
}
