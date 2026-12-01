//! The assessor model's tools (port/rob.rs: Key's own tools, the review's custom ones) as
//! packages of this model, so they get a risk-of-bias database like the shipped packages, are
//! listed by `review.rob.tools` with a review, and are set up by `review.rob.setup`.
//!
//! A classic tool whose id a shipped package also uses is keyed `classic:<id>` (its domains and
//! levels differ from the package's).
use super::{Choice, Citation, Domain, Item, Level, Licence, Tool};
use crate::port::events::Event;
use crate::port::rob as v1;
use crate::spec::ReviewSpec;
use std::collections::BTreeMap;

pub const PREFIX: &str = "classic:";

/// The database key (and package id) of a classic tool.
pub fn key(id: &str) -> String {
    if super::tools().iter().any(|t| t.id == id) { format!("{PREFIX}{id}") } else { id.to_string() }
}

/// The classic tool id a key names.
pub fn classic_id(key: &str) -> &str {
    key.strip_prefix(PREFIX).unwrap_or(key)
}

/// A question's item id (question ids repeat across a classic tool's domains).
pub fn item(domain: &str, question: &str) -> String {
    format!("{domain}.{question}")
}

pub fn convert(t: &v1::Tool) -> Tool {
    Tool {
        id: key(&t.id),
        name: t.name.clone(),
        title: t.name.clone(),
        version: t.version.clone(),
        design: t.design.clone(),
        level: if t.level.is_empty() { "study".into() } else { t.level.clone() },
        url: t.url.clone(),
        citation: Citation::default(),
        licence: Licence { name: t.licence.clone(), wording: "labels".into(), ..Default::default() },
        answers: t.option_sets.iter().map(|(k, opts)| (k.clone(), opts.iter().map(|o| Choice { id: o.id.clone(), label: o.label.clone() }).collect())).collect(),
        levels: t.levels.iter().map(|l| Level { id: l.id.clone(), label: l.label.clone(), tone: l.tone.clone(), symbol: l.symbol.clone() }).collect(),
        domains: t
            .domains
            .iter()
            .map(|d| Domain {
                id: d.id.clone(),
                short: d.short.clone(),
                label: d.name.clone(),
                algorithm: "none".into(),
                applicability: d.applicability,
                items: d.questions.iter().map(|q| Item { id: item(&d.id, &q.id), label: q.text.clone(), wording: None, answers: q.options.clone(), ask: None, critical: false, ..Default::default() }).collect(),
                intro: Vec::new(),
            })
            .collect(),
        overall: "worst".into(),
        scored: false,
        items_pending: None,
        draft: false,
        ..Default::default()
    }
}

/// The review's own tools (saved or edited in it), as its saves left them.
pub fn custom_tools(spec: &ReviewSpec) -> BTreeMap<String, v1::Tool> {
    let mut events: Vec<Event> = spec.extra.rob_tools.iter().filter_map(|v| serde_json::from_value(v.clone()).ok()).collect();
    events.sort_by(|a, b| a.order_key().cmp(&b.order_key()));
    let mut out = BTreeMap::new();
    for e in events {
        if e.payload.get("deleted").and_then(serde_json::Value::as_bool).unwrap_or(false) {
            out.remove(e.payload["id"].as_str().unwrap_or(""));
        } else if let Ok(t) = serde_json::from_value::<v1::Tool>(e.payload["tool"].clone()) {
            out.insert(t.id.clone(), t);
        }
    }
    out
}

/// A classic tool by its key: the review's own, else one Key ships with the assessor model.
pub fn classic(spec: &ReviewSpec, key: &str) -> Option<v1::Tool> {
    let id = classic_id(key);
    custom_tools(spec).remove(id).or_else(|| v1::builtin_tools().into_iter().find(|t| t.id == id)).filter(|t| self::key(&t.id) == key)
}

/// A tool for a review: a shipped package, else a classic tool (the review's own or Key's).
pub fn review_tool(spec: &ReviewSpec, id: &str) -> Result<Tool, String> {
    if !id.starts_with(PREFIX) {
        if let Ok(t) = super::tool(id) {
            return Ok(t);
        }
    }
    classic(spec, id).map(|t| convert(&t)).ok_or_else(|| format!("No risk-of-bias tool {id} in this review"))
}
