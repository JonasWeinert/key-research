//! The person's own automations (A1, org.key.automations): "when this happens, or at these
//! times, and these conditions hold, run these actions". Each automation is one of the plugin's
//! `automations` records:
//!
//! - `trigger`, tagged by `kind`:
//!   - `event` — a fact the kernel journals (`item.created`, `item.updated`, `tag.changed`, a
//!     family with `.*`, a plugin's own `<id>.<name>`, or several with commas), optionally only for some item kinds
//!     (`kinds`) or changed fields (`fields`);
//!   - `row` — a database's rows created, updated or deleted (`on`), optionally only when some
//!     `columns` changed (from `database.changed`, which names its rows and columns);
//!   - `schedule` — every `everyMinutes`;
//!   - `cron` — a five-field cron expression on the wall clock (minute, hour, day of month,
//!     month, day of week; `*`, lists, ranges and steps).
//! - `conditions`: source filters (the library's filter tokens) the event's item must match.
//! - `steps`: catalogue actions with a parameter template. A string `"{{path}}"` is replaced by
//!   the value at `path` in the run's context (`event.*`, `item.*`, `row.id`, `automation.*`,
//!   `now`), keeping its type; `{{path}}` inside a longer string is replaced by its text.
//!
//! This module decides what to run; the plugin's main half runs each call through the kernel
//! (permissions, audit, journal) as `plugin:org.key.automations` and reports back here. An
//! automation fires at most [`RATE`] times a minute, so one whose action makes its own trigger
//! again cannot loop. Runs of a whole-library fact that the limit holds back make one run a
//! minute later (the clock's tick), so the last change of a burst is not lost.
//!
//! A database's auto-add rules ("keep adding") are automations too: one per rule, on
//! the library's changes ([`AUTO_ADD_EVENTS`]), running `database.autoAdd.run` for that rule ([`auto_add_automation`]).
//! The rule's kind, filters and the items it has considered stay with the database.
use crate::Filter;
use crate::databases::AutoAddRule;
use crate::plugin_data::{Declaration, NoUpgrader, PluginId, RecordWrite};
use crate::{Result, Store, e, now_ms};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json, json};
use std::collections::HashMap;
use std::sync::Mutex;

pub const PLUGIN: &str = "org.key.automations";
pub const COLLECTION: &str = "automations";
/// Runs an automation may make in a minute.
pub const RATE: usize = 20;
/// Steps an automation may have.
pub const MAX_STEPS: usize = 20;
/// Ids of the automations that are a database's auto-add rules: this, then the rule's id.
pub const AUTO_ADD: &str = "database-auto-add-";

/// The facts an auto-add rule follows: any change to the library's items, notes, files,
/// collections or tags (what used to move the host's change generation).
pub const AUTO_ADD_EVENTS: &str = "library.*, item.*, note.*, file.*, collection.changed, tag.changed, import.finished";

/// The automation an auto-add rule is: on each library change, add that rule's new matches.
pub fn auto_add_automation(rule: &AutoAddRule) -> Automation {
    Automation {
        id: format!("{AUTO_ADD}{}", rule.id),
        name: rule.label.clone(),
        enabled: true,
        trigger: Trigger::Event { event: AUTO_ADD_EVENTS.into(), kinds: vec![], fields: vec![] },
        conditions: vec![],
        steps: vec![Step { action: "database.autoAdd.run".into(), params: json!({ "databaseId": rule.database_id, "ruleId": rule.id }) }],
        next_at: None,
        last_run_at: None,
        runs: 0,
        last_error: None,
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Trigger {
    #[serde(rename_all = "camelCase")]
    Event {
        event: String,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        kinds: Vec<String>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        fields: Vec<String>,
    },
    #[serde(rename_all = "camelCase")]
    Row {
        database: String,
        /// created | updated | deleted
        on: Vec<String>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        columns: Vec<String>,
    },
    #[serde(rename_all = "camelCase")]
    Schedule { every_minutes: u32 },
    Cron { cron: String },
}

/// One action an automation runs.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Step {
    pub action: String,
    #[serde(default)]
    pub params: Json,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Automation {
    #[serde(default)]
    pub id: String,
    pub name: String,
    #[serde(default = "yes")]
    pub enabled: bool,
    pub trigger: Trigger,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub conditions: Vec<Filter>,
    pub steps: Vec<Step>,
    /// When a schedule or cron automation runs next (ms).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_run_at: Option<i64>,
    #[serde(default)]
    pub runs: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
}

fn yes() -> bool {
    true
}

/// One action to run, its parameters filled in.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Call {
    pub automation: String,
    pub action: String,
    pub params: Json,
}

pub fn validate(automation: &Automation) -> Result<()> {
    if automation.name.trim().is_empty() {
        return Err("Name the automation".into());
    }
    if automation.steps.is_empty() || automation.steps.len() > MAX_STEPS {
        return Err(format!("An automation runs 1 to {MAX_STEPS} actions"));
    }
    if let Some(step) = automation.steps.iter().find(|s| !s.action.contains('.') || s.action.starts_with("automations.")) {
        return Err(format!("An automation can't run {}", step.action));
    }
    match &automation.trigger {
        Trigger::Event { event, .. } if event.trim().is_empty() => Err("Choose the event".into()),
        Trigger::Row { database, on, .. } if database.trim().is_empty() || on.is_empty() || on.iter().any(|o| !["created", "updated", "deleted"].contains(&o.as_str())) => {
            Err("Choose the database and whether rows are created, updated or deleted".into())
        }
        Trigger::Schedule { every_minutes } if *every_minutes == 0 => Err("Run it at least every minute".into()),
        Trigger::Cron { cron } => Cron::parse(cron).map(|_| ()),
        _ => Ok(()),
    }
}

// ── Cron ──────────────────────────────────────────────────────────────────────────────

/// A five-field cron expression.
#[derive(Clone, Debug, PartialEq)]
pub struct Cron {
    minutes: Vec<bool>,
    hours: Vec<bool>,
    days: Vec<bool>,
    months: Vec<bool>,
    weekdays: Vec<bool>,
    any_day: bool,
    any_weekday: bool,
}

fn field(text: &str, low: u32, high: u32) -> Result<Vec<bool>> {
    let mut set = vec![false; high as usize + 1];
    for part in text.split(',') {
        let (range, step) = match part.split_once('/') {
            Some((r, s)) => (r, s.parse::<u32>().ok().filter(|s| *s > 0).ok_or_else(|| format!("Not a cron step: {part}"))?),
            None => (part, 1),
        };
        let (from, to) = match range {
            "*" => (low, high),
            r => match r.split_once('-') {
                Some((a, b)) => (a.parse().map_err(|_| format!("Not a cron value: {part}"))?, b.parse().map_err(|_| format!("Not a cron value: {part}"))?),
                None => {
                    let v: u32 = r.parse().map_err(|_| format!("Not a cron value: {part}"))?;
                    (v, if part.contains('/') { high } else { v })
                }
            },
        };
        if from < low || to > high || from > to {
            return Err(format!("Cron value out of range: {part}"));
        }
        let mut v = from;
        while v <= to {
            set[v as usize] = true;
            v += step;
        }
    }
    Ok(set)
}

/// Days since 1970-01-01 → (year, month 1–12, day 1–31) (Howard Hinnant's civil_from_days).
fn civil(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}

impl Cron {
    pub fn parse(text: &str) -> Result<Cron> {
        let parts: Vec<&str> = text.split_whitespace().collect();
        let [m, h, dom, mon, dow] = parts[..] else { return Err("A cron expression has five fields: minute hour day month weekday".into()) };
        let mut weekdays = field(dow, 0, 7)?;
        if weekdays[7] {
            weekdays[0] = true;
        }
        Ok(Cron { minutes: field(m, 0, 59)?, hours: field(h, 0, 23)?, days: field(dom, 1, 31)?, months: field(mon, 1, 12)?, weekdays, any_day: dom == "*", any_weekday: dow == "*" })
    }

    /// The first minute after `after` (ms) the expression names, on a wall clock `offset`
    /// minutes ahead of UTC; None when there is none within a year (30 February).
    pub fn next(&self, after: i64, offset: i64) -> Option<i64> {
        let mut minute = (after + offset * 60_000).div_euclid(60_000) + 1;
        let end = minute + 366 * 24 * 60;
        while minute < end {
            let days = minute.div_euclid(1440);
            let (_, month, day) = civil(days);
            let weekday = (days + 4).rem_euclid(7) as usize;
            let day_ok = match (self.any_day, self.any_weekday) {
                (true, true) => true,
                (true, false) => self.weekdays[weekday],
                (false, true) => self.days[day as usize],
                (false, false) => self.days[day as usize] || self.weekdays[weekday],
            };
            if !self.months[month as usize] || !day_ok {
                minute = (days + 1) * 1440;
                continue;
            }
            let of_day = minute.rem_euclid(1440);
            if !self.hours[(of_day / 60) as usize] {
                minute = days * 1440 + (of_day / 60 + 1) * 60;
                continue;
            }
            if self.minutes[(of_day % 60) as usize] {
                return Some(minute * 60_000 - offset * 60_000);
            }
            minute += 1;
        }
        None
    }
}

/// When a timed automation runs next after `after`; None for event triggers.
pub fn next_run(trigger: &Trigger, after: i64, offset: i64) -> Option<i64> {
    match trigger {
        Trigger::Schedule { every_minutes } => Some(after + i64::from(*every_minutes) * 60_000),
        Trigger::Cron { cron } => Cron::parse(cron).ok()?.next(after, offset),
        _ => None,
    }
}

// ── Templates ─────────────────────────────────────────────────────────────────────────

fn lookup<'a>(context: &'a Json, path: &str) -> Option<&'a Json> {
    // Keys may hold dots (`item.kind` in a fact's data): try the longest key first.
    let mut value = context;
    let mut rest = path;
    'outer: while !rest.is_empty() {
        let object = value.as_object()?;
        let mut end = rest.len();
        loop {
            let key = &rest[..end];
            if let Some(next) = object.get(key) {
                value = next;
                rest = rest[end..].strip_prefix('.').unwrap_or("");
                continue 'outer;
            }
            match rest[..end].rfind('.') {
                Some(dot) => end = dot,
                None => return None,
            }
        }
    }
    Some(value)
}

fn text_of(value: &Json) -> String {
    match value {
        Json::String(s) => s.clone(),
        Json::Null => String::new(),
        other => other.to_string(),
    }
}

/// The template with each `{{path}}` filled from `context`.
pub fn render(template: &Json, context: &Json) -> Json {
    match template {
        Json::String(s) => {
            let trimmed = s.trim();
            if let Some(path) = trimmed.strip_prefix("{{").and_then(|t| t.strip_suffix("}}")).filter(|p| !p.contains("{{")) {
                return lookup(context, path.trim()).cloned().unwrap_or(Json::Null);
            }
            let mut out = String::new();
            let mut rest = s.as_str();
            while let Some(start) = rest.find("{{") {
                let Some(len) = rest[start..].find("}}") else { break };
                out.push_str(&rest[..start]);
                out.push_str(&lookup(context, rest[start + 2..start + len].trim()).map(text_of).unwrap_or_default());
                rest = &rest[start + len + 2..];
            }
            out.push_str(rest);
            Json::String(out)
        }
        Json::Array(items) => Json::Array(items.iter().map(|i| render(i, context)).collect()),
        Json::Object(map) => Json::Object(map.iter().map(|(k, v)| (k.clone(), render(v, context))).collect()),
        other => other.clone(),
    }
}

// ── Matching ──────────────────────────────────────────────────────────────────────────

/// `pattern` is a fact's name, a family (`item.*`), `*`, or several of those with commas.
fn event_matches(pattern: &str, name: &str) -> bool {
    pattern.split(',').map(str::trim).filter(|p| !p.is_empty()).any(|pattern| match pattern.strip_suffix(".*") {
        Some(family) => name.len() > family.len() && name.starts_with(family) && name.as_bytes()[family.len()] == b'.',
        None => pattern == name || pattern == "*",
    })
}

fn strings(value: &Json) -> Vec<String> {
    value.as_array().into_iter().flatten().filter_map(Json::as_str).map(str::to_string).collect()
}

/// A fact's data, wherever the bus put it (`payload` or `data`), with its name.
fn fact_data(event: &Json) -> Json {
    let mut data = event.get("payload").or_else(|| event.get("data")).filter(|d| d.is_object()).cloned().unwrap_or_else(|| json!({}));
    if let Some(context) = event.get("context").and_then(Json::as_object) {
        for (k, v) in context {
            data.as_object_mut().map(|d| d.entry(k.clone()).or_insert(v.clone()));
        }
    }
    data["name"] = event["name"].clone();
    data
}

/// The runs of `automation` an event makes: one context for each item or row it is about.
fn contexts(store: &Store, automation: &Automation, event: &Json) -> Result<Vec<Json>> {
    let name = event["name"].as_str().unwrap_or_default();
    let data = fact_data(event);
    let mut out = Vec::new();
    match &automation.trigger {
        Trigger::Event { event: pattern, kinds, fields } => {
            if !event_matches(pattern, name) {
                return Ok(out);
            }
            if !kinds.is_empty() && !data["item.kind"].as_str().is_some_and(|k| kinds.iter().any(|w| w == k)) {
                return Ok(out);
            }
            if !fields.is_empty() && !strings(&data["fields"]).iter().any(|f| fields.contains(f)) {
                return Ok(out);
            }
            let item = data["itemId"].as_str().or(data["sourceId"].as_str());
            let mut context = json!({ "event": data });
            if let Some(id) = item {
                if !automation.conditions.is_empty() && !crate::rules::matches(&*store.read()?, id, &automation.conditions)? {
                    return Ok(out);
                }
                if let Some(source) = store.source(id)? {
                    context["item"] = serde_json::to_value(&source).map_err(e)?;
                }
            } else if !automation.conditions.is_empty() {
                return Ok(out);
            }
            out.push(context);
        }
        Trigger::Row { database, on, columns } => {
            if name != "database.changed" || data["databaseId"].as_str() != Some(database.as_str()) {
                return Ok(out);
            }
            let changed = strings(&data["columns"]);
            let created = strings(&data["createdRowIds"]);
            let deleted = strings(&data["deletedRowIds"]);
            let column_ok = columns.is_empty() || changed.iter().any(|c| columns.contains(c));
            for row in strings(&data["rowIds"]) {
                let how = if created.contains(&row) {
                    "created"
                } else if deleted.contains(&row) {
                    "deleted"
                } else {
                    "updated"
                };
                if !on.iter().any(|o| o == how) || (how == "updated" && !column_ok) {
                    continue;
                }
                out.push(json!({ "event": data, "row": { "id": row, "change": how } }));
            }
        }
        _ => {}
    }
    Ok(out)
}

static FIRED: Mutex<Option<HashMap<String, Vec<i64>>>> = Mutex::new(None);

/// Whether `id` may fire `n` more times now (and counts them).
fn allow(id: &str, n: usize, now: i64) -> usize {
    let mut guard = FIRED.lock().unwrap_or_else(|e| e.into_inner());
    let times = guard.get_or_insert_with(HashMap::new).entry(id.to_string()).or_default();
    times.retain(|t| now - t < 60_000);
    let room = RATE.saturating_sub(times.len()).min(n);
    times.extend(std::iter::repeat_n(now, room));
    room
}

fn calls(automation: &Automation, contexts: Vec<Json>, now: i64) -> Vec<Call> {
    let mut out = Vec::new();
    for mut context in contexts {
        context["automation"] = json!({ "id": automation.id, "name": automation.name });
        context["now"] = json!(now);
        for step in &automation.steps {
            out.push(Call { automation: automation.id.clone(), action: step.action.clone(), params: render(&step.params, &context) });
        }
    }
    out
}

/// The workspace's automations (org.key.automations' records).
pub struct Automations<'a>(pub &'a Store);

impl Automations<'_> {
    fn plugin() -> PluginId {
        PluginId::new(PLUGIN).expect("the automations plugin's id")
    }

    /// org.key.automations' `data` section (its manifest says the same).
    pub fn declaration() -> Declaration {
        serde_json::from_value(json!({ "version": 1, "collections": [
            { "name": COLLECTION, "scope": "plugin", "schema": { "type": "object", "required": ["name", "trigger", "steps"] } }
        ] }))
        .expect("the automations declaration")
    }

    fn ensure(&self) -> Result<()> {
        let current = self.0.plugin_data_declaration(&Self::plugin())?;
        if current.as_ref().is_none_or(|(state, d)| state != "active" || *d != Self::declaration()) {
            self.0.declare_plugin_data(&Self::plugin(), &Self::declaration())?;
        }
        Ok(())
    }

    pub fn list(&self) -> Result<Vec<Automation>> {
        self.ensure()?;
        let mut out = Vec::new();
        let mut cursor: Option<String> = None;
        loop {
            let page = self.0.list_plugin_records(&Self::plugin(), COLLECTION, None, Some(200), cursor.as_deref(), &NoUpgrader)?;
            out.extend(page.records.into_iter().filter_map(|r| serde_json::from_value::<Automation>(r.data).ok().map(|a| Automation { id: r.id, ..a })));
            match page.cursor {
                Some(next) => cursor = Some(next),
                None => break,
            }
        }
        out.sort_by(|a, b| (a.name.to_lowercase(), &a.id).cmp(&(b.name.to_lowercase(), &b.id)));
        Ok(out)
    }

    fn put(&self, automation: &Automation, undoable: bool) -> Result<String> {
        let mut data = serde_json::to_value(automation).map_err(e)?;
        data.as_object_mut().map(|d| d.remove("id"));
        let id = Some(automation.id.clone()).filter(|id| !id.is_empty());
        let write = RecordWrite { collection: COLLECTION.into(), id, item: None, data, expected_revision: None };
        Ok(self.0.put_plugin_record(&Self::plugin(), &write, undoable)?.0)
    }

    /// Adds an automation (no id) or replaces one; undoable. A timed one gets its next run
    /// (`offset`: the wall clock's minutes ahead of UTC).
    pub fn save(&self, automation: &Automation, offset: i64) -> Result<Automation> {
        validate(automation)?;
        self.ensure()?;
        let kept = (!automation.id.is_empty()).then(|| self.list()).transpose()?.and_then(|all| all.into_iter().find(|a| a.id == automation.id));
        let mut saved = automation.clone();
        if let Some(kept) = &kept {
            (saved.last_run_at, saved.runs, saved.last_error) = (kept.last_run_at, kept.runs, kept.last_error.clone());
        }
        saved.next_at = if saved.enabled { next_run(&saved.trigger, now_ms(), offset) } else { None };
        saved.id = self.put(&saved, true)?;
        Ok(saved)
    }

    /// Deletes an automation; an auto-add rule's also ends the rule (rows it added stay).
    pub fn delete(&self, id: &str) -> Result<bool> {
        self.ensure()?;
        let deleted = self.0.delete_plugin_record(&Self::plugin(), COLLECTION, id, None, true)?;
        if let Some(rule) = id.strip_prefix(AUTO_ADD) {
            self.0.db()?.execute("DELETE FROM db_auto_add WHERE id=?", [rule]).map_err(e)?;
        }
        Ok(deleted)
    }

    /// Saves the automation of an auto-add rule (when the rule is made).
    pub fn add_auto_add(&self, rule: &AutoAddRule) -> Result<()> {
        self.ensure()?;
        self.put(&auto_add_automation(rule), false).map(|_| ())
    }

    /// Removes the automation of an auto-add rule (when the rule goes).
    pub fn remove_auto_add(&self, rule_id: &str) -> Result<()> {
        self.ensure()?;
        self.0.delete_plugin_record(&Self::plugin(), COLLECTION, &format!("{AUTO_ADD}{rule_id}"), None, false).map(|_| ())
    }

    /// Auto-add rules made before rules were automations get theirs; automations whose rule
    /// is gone (its database deleted) go. Returns how many it added.
    pub fn adopt_auto_add(&self) -> Result<usize> {
        let have: Vec<String> = self.list()?.into_iter().filter_map(|a| a.id.strip_prefix(AUTO_ADD).map(str::to_string)).collect();
        let mut rules = Vec::new();
        for database in self.0.databases_with_auto_add()? {
            rules.extend(self.0.database_auto_add_rules(&database)?);
        }
        let mut added = 0;
        for rule in rules.iter().filter(|r| !have.contains(&r.id)) {
            self.add_auto_add(rule)?;
            added += 1;
        }
        for gone in have.iter().filter(|id| !rules.iter().any(|r| &r.id == *id)) {
            self.remove_auto_add(gone)?;
        }
        Ok(added)
    }

    /// The calls an event makes (a fact as the bus delivers it: `{name, payload|data}`).
    pub fn on_event(&self, event: &Json) -> Result<Vec<Call>> {
        let now = now_ms();
        let mut out = Vec::new();
        for automation in self.list()?.into_iter().filter(|a| a.enabled && matches!(a.trigger, Trigger::Event { .. } | Trigger::Row { .. })) {
            let found = contexts(self.0, &automation, event)?;
            let room = allow(&automation.id, found.len(), now);
            // A whole-library fact held back: one run on the next tick after a minute.
            if room < found.len() && found.iter().all(|c| c.get("item").is_none() && c.get("row").is_none()) && automation.next_at.is_none() {
                let mut later = automation.clone();
                later.next_at = Some(now + 60_000);
                self.put(&later, false)?;
            }
            out.extend(calls(&automation, found.into_iter().take(room).collect(), now));
        }
        Ok(out)
    }

    /// The calls of timed automations due at `now`; each gets its next run.
    pub fn due(&self, now: i64, offset: i64) -> Result<Vec<Call>> {
        let mut out = Vec::new();
        for mut automation in self.list()?.into_iter().filter(|a| a.enabled) {
            let Some(at) = automation.next_at.or_else(|| next_run(&automation.trigger, now, offset)) else { continue };
            if automation.next_at.is_none() || at > now {
                if automation.next_at.is_none() {
                    automation.next_at = Some(at);
                    self.put(&automation, false)?;
                }
                continue;
            }
            // Missed runs (Key was closed) make one run, not a run for each.
            automation.next_at = next_run(&automation.trigger, now, offset);
            self.put(&automation, false)?;
            if allow(&automation.id, 1, now) == 1 {
                out.extend(calls(&automation, vec![json!({ "event": { "name": "schedule", "at": at } })], now));
            }
        }
        Ok(out)
    }

    /// The calls of a run asked for now (`automations.run`), with an optional context.
    pub fn run_now(&self, id: &str, context: Option<Json>) -> Result<Vec<Call>> {
        let automation = self.list()?.into_iter().find(|a| a.id == id).ok_or("No such automation")?;
        Ok(calls(&automation, vec![context.unwrap_or_else(|| json!({ "event": { "name": "manual" } }))], now_ms()))
    }

    /// Records how an automation's run went.
    pub fn record(&self, id: &str, error: Option<String>) -> Result<()> {
        let Some(mut automation) = self.list()?.into_iter().find(|a| a.id == id) else { return Ok(()) };
        automation.last_run_at = Some(now_ms());
        automation.runs += 1;
        automation.last_error = error;
        self.put(&automation, false).map(|_| ())
    }
}

/// A fact as the bus delivers it, for tests and callers.
pub fn fact(name: &str, data: Json) -> Json {
    let mut out = Map::new();
    out.insert("name".into(), json!(name));
    out.insert("payload".into(), data);
    Json::Object(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(y: i64, mo: u32, d: u32, h: i64, mi: i64) -> i64 {
        // days_from_civil
        let y2 = if mo <= 2 { y - 1 } else { y };
        let era = y2.div_euclid(400);
        let yoe = y2 - era * 400;
        let mp = (i64::from(mo) + 9) % 12;
        let doy = (153 * mp + 2) / 5 + i64::from(d) - 1;
        let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
        let days = era * 146_097 + doe - 719_468;
        (days * 1440 + h * 60 + mi) * 60_000
    }

    #[test]
    fn cron_finds_the_next_wall_clock_minute() {
        // Weekdays at 9:30, on a clock an hour ahead of UTC. 2026-12-05 is a Saturday.
        let cron = Cron::parse("30 9 * * 1-5").unwrap();
        let next = cron.next(at(2026, 12, 5, 12, 0), 60).unwrap();
        assert_eq!(next, at(2026, 12, 7, 8, 30), "Monday 9:30 local is 8:30 UTC");
        assert_eq!(Cron::parse("*/15 * * * *").unwrap().next(at(2026, 1, 1, 0, 7), 0), Some(at(2026, 1, 1, 0, 15)));
        assert_eq!(Cron::parse("0 0 1 1 *").unwrap().next(at(2026, 6, 1, 0, 0), 0), Some(at(2027, 1, 1, 0, 0)));
        assert_eq!(Cron::parse("0 0 30 2 *").unwrap().next(at(2026, 1, 1, 0, 0), 0), None);
        assert!(Cron::parse("61 * * * *").is_err() && Cron::parse("* * *").is_err());
    }

    #[test]
    fn templates_keep_types_and_fill_text() {
        let context = json!({"event": {"itemId": "s1", "item.kind": "pdf", "fields": ["title"]}, "row": {"id": "r1"}});
        let out = render(&json!({"ids": ["{{event.itemId}}"], "fields": "{{event.fields}}", "note": "New {{event.item.kind}} in {{row.id}}", "n": 2}), &context);
        assert_eq!(out, json!({"ids": ["s1"], "fields": ["title"], "note": "New pdf in r1", "n": 2}));
    }

    #[test]
    fn events_rows_and_schedules_make_calls_once_and_within_the_rate() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let automations = Automations(&store);
        let mut fields = Map::new();
        fields.insert("title".into(), json!("Deep learning"));
        let paper = store.insert_source(crate::SourceInput { kind: "pdf".into(), fields, ..Default::default() }).unwrap().id;
        let tag = |trigger: Json, conditions: Json| -> Automation {
            serde_json::from_value(json!({"name": "Tag", "trigger": trigger, "conditions": conditions, "steps": [{"action": "library.tag.add", "params": {"ids": ["{{event.itemId}}"], "tag": "new {{item.title}}"}}]})).unwrap()
        };
        let on_pdf = automations.save(&tag(json!({"kind": "event", "event": "item.*", "kinds": ["pdf"]}), json!([{"field": "title", "op": "contains", "value": "deep"}])), 0).unwrap();
        automations.save(&tag(json!({"kind": "event", "event": "item.created", "kinds": ["web"]}), json!([])), 0).unwrap();
        let calls = automations.on_event(&fact("item.created", json!({"itemId": paper, "item.kind": "pdf"}))).unwrap();
        assert_eq!(calls, vec![Call { automation: on_pdf.id.clone(), action: "library.tag.add".into(), params: json!({"ids": [paper], "tag": "new Deep learning"}) }]);
        assert!(automations.on_event(&fact("item.created", json!({"itemId": "nope", "item.kind": "pdf"}))).unwrap().is_empty(), "the conditions hold for the item");

        let row: Automation = serde_json::from_value(json!({"name": "Rows", "trigger": {"kind": "row", "database": "d1", "on": ["created"]}, "steps": [{"action": "database.apply", "params": {"databaseId": "d1", "row": "{{row.id}}"}}]})).unwrap();
        let row = automations.save(&row, 0).unwrap();
        let calls = automations.on_event(&fact("database.changed", json!({"databaseId": "d1", "rowIds": ["a", "b"], "createdRowIds": ["b"], "columns": ["status"]}))).unwrap();
        assert_eq!(calls.iter().map(|c| (c.automation.as_str(), c.params["row"].as_str())).collect::<Vec<_>>(), [(row.id.as_str(), Some("b"))]);

        let timed: Automation = serde_json::from_value(json!({"name": "Hourly", "trigger": {"kind": "schedule", "everyMinutes": 60}, "steps": [{"action": "feeds.poll", "params": {}}]})).unwrap();
        let timed = automations.save(&timed, 0).unwrap();
        let next = timed.next_at.unwrap();
        assert!(automations.due(next - 1, 0).unwrap().is_empty());
        assert_eq!(automations.due(next + 5 * 3_600_000, 0).unwrap().len(), 1, "missed runs make one");
        assert!(automations.due(next + 5 * 3_600_000, 0).unwrap().is_empty());
        automations.record(&timed.id, Some("Refused".into())).unwrap();
        let kept = automations.list().unwrap().into_iter().find(|a| a.id == timed.id).unwrap();
        assert_eq!((kept.runs, kept.last_error.as_deref()), (1, Some("Refused")));

        let burst: usize = (0..30).map(|_| automations.on_event(&fact("item.updated", json!({"itemId": paper, "item.kind": "pdf"}))).unwrap().len()).sum();
        assert_eq!(burst, RATE - 1, "an automation fires at most RATE times a minute (one was used above)");
        assert!(validate(&serde_json::from_value(json!({"name": "Loop", "trigger": {"kind": "schedule", "everyMinutes": 5}, "steps": [{"action": "automations.run", "params": {}}]})).unwrap()).is_err());
    }
}
