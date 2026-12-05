use super::*;

#[derive(Clone, Debug, PartialEq)]
pub enum SortKey {
    Null,
    Number(f64),
    Text(String),
    Bool(bool),
    List(Vec<(usize, String)>),
}
impl SortKey {
    pub fn compare(&self, other: &Self) -> Ordering {
        match (self, other) {
            (Self::Null, Self::Null) => Ordering::Equal,
            (Self::Null, _) => Ordering::Greater,
            (_, Self::Null) => Ordering::Less,
            (Self::Number(a), Self::Number(b)) => a.partial_cmp(b).unwrap_or(Ordering::Equal),
            (Self::Text(a), Self::Text(b)) => a.cmp(b),
            (Self::Bool(a), Self::Bool(b)) => a.cmp(b),
            (Self::List(a), Self::List(b)) => a.cmp(b),
            _ => {
                let rank = |key: &Self| match key {
                    Self::Number(_) => 0,
                    Self::Text(_) => 1,
                    Self::Bool(_) => 2,
                    Self::List(_) => 3,
                    Self::Null => 4,
                };
                rank(self).cmp(&rank(other))
            }
        }
    }
}
/// Behavior shared by the stored column types. Null is the empty value for every type.
pub trait ColumnType: Sync {
    fn valid(&self, value: &Json, config: &Json) -> bool;
    fn editable(&self) -> bool {
        true
    }
    fn valid_filter(&self, op: &str, value: &Json, config: &Json) -> bool {
        matches!(op, "empty" | "notEmpty") || self.valid(value, config)
    }
    fn value<'a>(&self, row: &'a SnapshotRow, col: &Column) -> std::borrow::Cow<'a, Json> {
        std::borrow::Cow::Borrowed(row.cells.get(&col.id).unwrap_or(&Json::Null))
    }
    fn sort_key(&self, value: &Json, _config: &Json) -> SortKey {
        basic_key(value)
    }
    fn compare(&self, a: &Json, b: &Json, config: &Json) -> Ordering {
        self.sort_key(a, config).compare(&self.sort_key(b, config))
    }
    fn operators(&self) -> &'static [&'static str] {
        BASIC
    }
    fn matches(&self, value: &Json, op: &str, expected: &Json, config: &Json) -> bool {
        match op {
            "is" => self.compare(value, expected, config) == Ordering::Equal,
            "isNot" => self.compare(value, expected, config) != Ordering::Equal,
            "empty" => empty(value),
            "notEmpty" => !empty(value),
            "contains" if value.is_array() && expected.is_string() => {
                value.as_array().is_some_and(|a| a.contains(expected))
            }
            "contains" => self
                .text(value, config)
                .to_lowercase()
                .contains(&self.text(expected, config).to_lowercase()),
            "greater" => {
                !empty(value) && self.compare(value, expected, config) == Ordering::Greater
            }
            "less" => !empty(value) && self.compare(value, expected, config) == Ordering::Less,
            _ => false,
        }
    }
    fn group(&self, value: &Json, _config: &Json) -> Json {
        value.clone()
    }
    fn text(&self, value: &Json, _config: &Json) -> String {
        match value {
            Json::String(s) => s.clone(),
            Json::Null => String::new(),
            v => v.to_string(),
        }
    }
    fn search_text(
        &self,
        value: &Json,
        config: &Json,
        _resolved: &std::collections::HashMap<ItemRef, crate::LinkEnd>,
    ) -> String {
        self.text(value, config)
    }
    fn convert(&self, value: &Json, _from: &str, config: &Json) -> Option<Json> {
        self.valid(value, config).then(|| value.clone())
    }
    fn normalize(&self, value: &Json) -> Json {
        value.clone()
    }
}
fn empty(v: &Json) -> bool {
    v.is_null() || v.as_str() == Some("") || v.as_array().is_some_and(Vec::is_empty)
}
fn basic_key(v: &Json) -> SortKey {
    if empty(v) {
        return SortKey::Null;
    }
    match v {
        Json::Number(n) => SortKey::Number(n.as_f64().unwrap_or(0.0)),
        Json::Bool(b) => SortKey::Bool(*b),
        Json::String(s) => SortKey::Text(s.to_lowercase()),
        _ => SortKey::Text(v.to_string().to_lowercase()),
    }
}
const BASIC: &[&str] = &["is", "isNot", "empty", "notEmpty"];
const TEXT_OPS: &[&str] = &["is", "isNot", "empty", "notEmpty", "contains"];
const ORDERED: &[&str] = &["is", "isNot", "empty", "notEmpty", "greater", "less"];
const DATE_OPS: &[&str] = &["is", "isNot", "empty", "notEmpty", "greater", "less", "onOrAfter", "onOrBefore", "between", "relative"];
fn string_conversion(v: &Json) -> Option<Json> {
    if v.is_string() || v.is_null() {
        Some(v.clone())
    } else if v.is_number() || v.is_boolean() {
        Some(Json::String(v.to_string()))
    } else {
        None
    }
}
struct Title;
impl ColumnType for Title {
    fn valid(&self, v: &Json, _: &Json) -> bool {
        v.is_null() || v.is_string()
    }
    fn operators(&self) -> &'static [&'static str] {
        TEXT_OPS
    }
    fn convert(&self, v: &Json, _: &str, _: &Json) -> Option<Json> {
        string_conversion(v)
    }
}
struct Text;
impl ColumnType for Text {
    fn valid(&self, v: &Json, _: &Json) -> bool {
        v.is_null() || v.is_string()
    }
    fn operators(&self) -> &'static [&'static str] {
        TEXT_OPS
    }
    fn convert(&self, v: &Json, from: &str, _: &Json) -> Option<Json> {
        // A plugin column's structured value becomes its compact JSON text.
        string_conversion(v).or_else(|| (from == "plugin").then(|| Json::String(v.to_string())))
    }
}
struct Url;
impl ColumnType for Url {
    fn valid(&self, v: &Json, _: &Json) -> bool {
        v.is_null() || v.as_str().is_some_and(|s| !s.trim().is_empty())
    }
    fn operators(&self) -> &'static [&'static str] {
        TEXT_OPS
    }
    fn convert(&self, v: &Json, _: &str, c: &Json) -> Option<Json> {
        let v = string_conversion(v)?;
        self.valid(&v, c).then(|| self.normalize(&v))
    }
    fn normalize(&self, v: &Json) -> Json {
        v.as_str()
            .map(|s| Json::String(s.trim().into()))
            .unwrap_or_else(|| v.clone())
    }
}
struct Number;
impl ColumnType for Number {
    fn valid(&self, v: &Json, _: &Json) -> bool {
        v.is_null() || v.is_number()
    }
    fn operators(&self) -> &'static [&'static str] {
        ORDERED
    }
    fn convert(&self, v: &Json, _: &str, _: &Json) -> Option<Json> {
        if v.is_null() || v.is_number() {
            Some(v.clone())
        } else {
            v.as_str()?
                .trim()
                .parse::<f64>()
                .ok()
                .and_then(serde_json::Number::from_f64)
                .map(Json::Number)
        }
    }
}
struct Checkbox;
impl ColumnType for Checkbox {
    fn valid(&self, v: &Json, _: &Json) -> bool {
        v.is_null() || v.is_boolean()
    }
}
// ISO calendar date or date-time; offset-bearing times compare in UTC. Date-only and
// local date-times use the same civil timeline (no implicit machine time zone).
pub(super) fn date_number(s: &str) -> Option<f64> {
    let b = s.as_bytes();
    if b.len() < 10 || b[4] != b'-' || b[7] != b'-' {
        return None;
    }
    let number = |a: usize, z: usize| -> Option<i64> {
        let x = b.get(a..z)?;
        if !x.iter().all(u8::is_ascii_digit) {
            return None;
        }
        std::str::from_utf8(x).ok()?.parse().ok()
    };
    let y = number(0, 4)?;
    let m = number(5, 7)?;
    let d = number(8, 10)?;
    if !(1..=12).contains(&m) {
        return None;
    }
    let leap = y % 4 == 0 && (y % 100 != 0 || y % 400 == 0);
    let days = [
        31,
        if leap { 29 } else { 28 },
        31,
        30,
        31,
        30,
        31,
        31,
        30,
        31,
        30,
        31,
    ];
    if d < 1 || d > days[(m - 1) as usize] {
        return None;
    }
    let yy = y - if m <= 2 { 1 } else { 0 };
    let era = yy.div_euclid(400);
    let yoe = yy - era * 400;
    let mp = m + if m > 2 { -3 } else { 9 };
    let day = era * 146097 + yoe * 365 + yoe / 4 - yoe / 100 + (153 * mp + 2) / 5 + d - 1;
    if b.len() == 10 {
        return Some((day * 86400) as f64);
    }
    if b.len() < 16 || !matches!(b[10], b'T' | b't') || b[13] != b':' {
        return None;
    }
    let h = number(11, 13)?;
    let min = number(14, 16)?;
    if h > 23 || min > 59 {
        return None;
    }
    let mut i = 16;
    let mut sec = 0.0;
    if b.get(i) == Some(&b':') {
        let n = number(i + 1, i + 3)?;
        if n > 59 {
            return None;
        }
        sec = n as f64;
        i += 3;
        if b.get(i) == Some(&b'.') {
            i += 1;
            let start = i;
            while b.get(i).is_some_and(u8::is_ascii_digit) {
                i += 1;
            }
            if i == start {
                return None;
            }
            sec += format!("0.{}", std::str::from_utf8(&b[start..i]).ok()?)
                .parse::<f64>()
                .ok()?;
        }
    }
    let mut offset = 0;
    if i < b.len() {
        if matches!(b[i], b'Z' | b'z') {
            i += 1;
        } else if matches!(b[i], b'+' | b'-') {
            let sign = if b[i] == b'+' { 1 } else { -1 };
            if b.get(i + 3) != Some(&b':') {
                return None;
            }
            let oh = number(i + 1, i + 3)?;
            let om = number(i + 4, i + 6)?;
            if oh > 23 || om > 59 {
                return None;
            }
            offset = sign * (oh * 3600 + om * 60);
            i += 6;
        } else {
            return None;
        }
    }
    if i != b.len() {
        return None;
    }
    Some((day * 86400 + h * 3600 + min * 60 - offset) as f64 + sec)
}
fn date_start(v: &Json) -> Option<f64> {
    date_number(
        v.as_str()
            .or_else(|| v.get("start").and_then(Json::as_str))?,
    )
}
// Invert the civil-day numbering used by the date column's parser.
pub(super) fn civil_date(day: i64) -> String {
    let era = day.div_euclid(146_097);
    let doe = day - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let mut year = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let date = doy - (153 * mp + 2) / 5 + 1;
    let month = mp + if mp < 10 { 3 } else { -9 };
    if month <= 2 { year += 1; }
    format!("{year:04}-{month:02}-{date:02}")
}

pub(super) fn unix_seconds() -> i64 {
    match std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH) {
        Ok(duration) => duration.as_secs() as i64,
        Err(error) => {
            let duration = error.duration();
            -(duration.as_secs() as i64) - i64::from(duration.subsec_nanos() != 0)
        }
    }
}

pub(super) fn local_day_at(seconds: i64, offset: i32) -> i64 {
    (seconds + offset as i64 * 60).div_euclid(86_400) + 719_468
}

#[derive(Clone, Copy)]
struct DateBound {
    instant: f64,
    civil_day: i64,
    exclusive: bool,
}

pub(super) struct DateRange {
    lower: Option<DateBound>,
    upper: Option<DateBound>,
    offset_minutes: i32,
}
impl DateRange {
    fn relative_kind(text: &str) -> Option<(&str, i64)> {
        match text {
            "today" | "thisWeek" | "thisMonth" => Some((text, 0)),
            _ => {
                let (kind, count) = text.split_once(':')?;
                if !matches!(kind, "nextDays" | "pastDays") { return None; }
                let count = count.parse::<i64>().ok().filter(|n| *n > 0)?;
                Some((kind, count))
            }
        }
    }
    pub(super) fn relative_at(text: &str, offset: i32, seconds: i64) -> Option<Self> {
        let (kind, count) = Self::relative_kind(text)?;
        let today = local_day_at(seconds, offset);
        let (first, last) = match kind {
            "today" => (today, today),
            "thisWeek" => {
                let first = today - (today - 719_468 + 3).rem_euclid(7);
                (first, first + 6)
            }
            "thisMonth" => {
                let date = civil_date(today);
                let year: i64 = date.get(..4)?.parse().ok()?;
                let month: usize = date.get(5..7)?.parse().ok()?;
                let day: i64 = date.get(8..10)?.parse().ok()?;
                let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
                let days = [31, if leap { 29 } else { 28 }, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
                let first = today - day + 1;
                (first, first + days[month - 1] - 1)
            }
            "nextDays" => (today, today.checked_add(count - 1)?),
            "pastDays" => (today.checked_sub(count - 1)?, today),
            _ => return None,
        };
        let offset_seconds = offset as f64 * 60.0;
        Some(Self {
            lower: Some(DateBound { instant: first as f64 * 86_400.0 - offset_seconds, civil_day: first, exclusive: false }),
            upper: Some(DateBound { instant: last.checked_add(1)? as f64 * 86_400.0 - offset_seconds, civil_day: last, exclusive: true }),
            offset_minutes: offset,
        })
    }
    fn bound(text: &str, offset: i32, upper: bool) -> Option<DateBound> {
        let parsed = date_number(text)?;
        let civil = date_number(text.get(..10)?)?;
        let date_only = text.len() == 10;
        Some(DateBound {
            instant: if date_only { parsed - offset as f64 * 60.0 + if upper { 86_400.0 } else { 0.0 } } else { parsed },
            civil_day: (civil / 86_400.0).floor() as i64,
            exclusive: upper && date_only,
        })
    }
    pub(super) fn new(op: &str, value: &Json, offset_minutes: i32) -> Option<Self> {
        if op == "relative" { return Self::relative_at(value.as_str()?, offset_minutes, unix_seconds()); }
        let (lower, upper) = match op {
            "onOrAfter" => (Some(Self::bound(value.as_str()?, offset_minutes, false)?), None),
            "onOrBefore" => (None, Some(Self::bound(value.as_str()?, offset_minutes, true)?)),
            "between" => (Some(Self::bound(value.get("start")?.as_str()?, offset_minutes, false)?),
                          Some(Self::bound(value.get("end")?.as_str()?, offset_minutes, true)?)),
            _ => return None,
        };
        if lower.zip(upper).is_some_and(|(start, end)| start.instant > end.instant || (start.instant == end.instant && end.exclusive)) {
            return None;
        }
        Some(Self { lower, upper, offset_minutes })
    }
    pub(super) fn matches(&self, value: &Json) -> bool {
        let Some(start) = value.as_str().or_else(|| value.get("start").and_then(Json::as_str)) else { return false };
        let end = value.get("end").and_then(Json::as_str).unwrap_or(start);
        if start.len() == 10 {
            let Some(start) = Self::bound(start, self.offset_minutes, false) else { return false };
            let Some(end) = Self::bound(end, self.offset_minutes, false) else { return false };
            return self.lower.is_none_or(|lower| end.civil_day >= lower.civil_day)
                && self.upper.is_none_or(|upper| start.civil_day <= upper.civil_day);
        }
        let Some(start) = Self::bound(start, self.offset_minutes, false) else { return false };
        let Some(end) = Self::bound(end, self.offset_minutes, end.len() == 10) else { return false };
        self.lower.is_none_or(|lower| if end.exclusive { end.instant > lower.instant } else { end.instant >= lower.instant })
            && self.upper.is_none_or(|upper| if upper.exclusive { start.instant < upper.instant } else { start.instant <= upper.instant })
    }
}
struct Date;
impl ColumnType for Date {
    fn matches(&self, value: &Json, op: &str, expected: &Json, config: &Json) -> bool {
        match op {
            "onOrAfter" | "onOrBefore" | "between" | "relative" => DateRange::new(op, expected, 0)
                .is_some_and(|range| range.matches(value)),
            "is" => self.compare(value, expected, config) == Ordering::Equal,
            "isNot" => self.compare(value, expected, config) != Ordering::Equal,
            "empty" => empty(value),
            "notEmpty" => !empty(value),
            "greater" => !empty(value) && self.compare(value, expected, config) == Ordering::Greater,
            "less" => !empty(value) && self.compare(value, expected, config) == Ordering::Less,
            _ => false,
        }
    }
    fn valid_filter(&self, op: &str, value: &Json, config: &Json) -> bool {
        match op {
            "onOrAfter" | "onOrBefore" => value.as_str().and_then(date_number).is_some(),
            "between" => {
                let start = value.get("start").and_then(Json::as_str).and_then(date_number);
                let end = value.get("end").and_then(Json::as_str).and_then(date_number);
                start.is_some() && end.is_some()
            }
            "relative" => value.as_str().and_then(DateRange::relative_kind).is_some(),
            "empty" | "notEmpty" => true,
            _ => self.valid(value, config),
        }
    }
    fn valid(&self, v: &Json, _: &Json) -> bool {
        if v.is_null() {
            return true;
        }
        let Some(start) = date_start(v) else {
            return false;
        };
        if v.is_string() {
            return true;
        }
        let Some(o) = v.as_object() else { return false };
        o.get("end").is_none_or(|e| {
            e.is_null()
                || e.as_str()
                    .and_then(date_number)
                    .is_some_and(|end| end >= start)
        })
    }
    fn sort_key(&self, v: &Json, _: &Json) -> SortKey {
        date_start(v).map(SortKey::Number).unwrap_or(SortKey::Null)
    }
    fn operators(&self) -> &'static [&'static str] {
        DATE_OPS
    }
}
pub(super) fn option(v: &Json, c: &Json) -> bool {
    v.as_str().is_some_and(|id| {
        options(c)
            .iter()
            .any(|o| o.get("id").and_then(Json::as_str) == Some(id))
    })
}
fn options(c: &Json) -> &[Json] {
    c.get("options")
        .and_then(Json::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[])
}
fn option_position(v: &Json, c: &Json) -> usize {
    v.as_str()
        .and_then(|id| {
            options(c)
                .iter()
                .position(|o| o.get("id").and_then(Json::as_str) == Some(id))
        })
        .unwrap_or(usize::MAX)
}
fn option_value(v: &Json, c: &Json) -> Json {
    options(c)
        .get(option_position(v, c))
        .cloned()
        .unwrap_or_else(|| v.clone())
}
fn option_text(v: &Json, c: &Json) -> String {
    let one = |v: &Json| {
        let o = option_value(v, c);
        o.get("name")
            .or_else(|| o.get("label"))
            .and_then(Json::as_str)
            .or_else(|| v.as_str())
            .unwrap_or("")
            .to_owned()
    };
    if let Some(a) = v.as_array() {
        a.iter().map(one).collect::<Vec<_>>().join(" ")
    } else {
        one(v)
    }
}
struct Select;
impl ColumnType for Select {
    fn valid(&self, v: &Json, c: &Json) -> bool {
        v.is_null() || option(v, c)
    }
    fn sort_key(&self, v: &Json, c: &Json) -> SortKey {
        if empty(v) {
            SortKey::Null
        } else {
            SortKey::List(vec![(
                option_position(v, c),
                v.as_str().unwrap_or("").to_string(),
            )])
        }
    }
    fn group(&self, v: &Json, c: &Json) -> Json {
        if v.is_null() {
            Json::Null
        } else {
            option_value(v, c)
        }
    }
    fn text(&self, v: &Json, c: &Json) -> String {
        option_text(v, c)
    }
}
struct MultiSelect;
impl ColumnType for MultiSelect {
    fn valid_filter(&self, op: &str, value: &Json, config: &Json) -> bool {
        if op == "contains" {
            option(value, config)
        } else {
            matches!(op, "empty" | "notEmpty") || self.valid(value, config)
        }
    }
    fn valid(&self, v: &Json, c: &Json) -> bool {
        v.is_null() || v.as_array().is_some_and(|a| a.iter().all(|v| option(v, c)))
    }
    fn sort_key(&self, v: &Json, c: &Json) -> SortKey {
        if empty(v) {
            return SortKey::Null;
        }
        let mut positions = v
            .as_array()
            .unwrap()
            .iter()
            .map(|v| (option_position(v, c), v.as_str().unwrap_or("").to_string()))
            .collect::<Vec<_>>();
        positions.sort_unstable();
        SortKey::List(positions)
    }
    fn group(&self, v: &Json, c: &Json) -> Json {
        if empty(v) {
            return Json::Null;
        }
        let mut a = v.as_array().unwrap().clone();
        a.sort_by_key(|v| (option_position(v, c), v.as_str().unwrap_or("").to_string()));
        Json::Array(a.iter().map(|v| option_value(v, c)).collect())
    }
    fn text(&self, v: &Json, c: &Json) -> String {
        option_text(v, c)
    }
    fn operators(&self) -> &'static [&'static str] {
        TEXT_OPS
    }
}
struct CreatedAt;
impl ColumnType for CreatedAt {
    fn editable(&self) -> bool {
        false
    }
    fn value<'a>(&self, row: &'a SnapshotRow, _: &Column) -> std::borrow::Cow<'a, Json> {
        std::borrow::Cow::Owned(Json::from(row.created_at))
    }
    fn valid(&self, v: &Json, _: &Json) -> bool {
        v.is_null() || v.is_i64() || v.is_u64()
    }
    fn operators(&self) -> &'static [&'static str] {
        ORDERED
    }
}
struct UpdatedAt;
impl ColumnType for UpdatedAt {
    fn editable(&self) -> bool {
        false
    }
    fn value<'a>(&self, row: &'a SnapshotRow, _: &Column) -> std::borrow::Cow<'a, Json> {
        std::borrow::Cow::Owned(Json::from(row.updated_at))
    }
    fn valid(&self, v: &Json, _: &Json) -> bool {
        v.is_null() || v.is_i64() || v.is_u64()
    }
    fn operators(&self) -> &'static [&'static str] {
        ORDERED
    }
}
pub fn column_type(kind: &str) -> Option<&'static dyn ColumnType> {
    match kind {
        "title" => Some(&Title),
        "text" => Some(&Text),
        "url" => Some(&Url),
        "number" => Some(&Number),
        "checkbox" => Some(&Checkbox),
        "date" => Some(&Date),
        "select" => Some(&Select),
        "multiSelect" => Some(&MultiSelect),
        "createdAt" => Some(&CreatedAt),
        "updatedAt" => Some(&UpdatedAt),
        "relation" => Some(&Relation),
        "lookup" => Some(&Lookup),
        "formula" => Some(&Formula),
        "rollup" => Some(&Rollup),
        "personCell" => Some(&super::person_cells::PersonCell),
        "plugin" => Some(&PluginValue),
        "pluginField" => Some(&PluginField),
        _ => None,
    }
}

/// Column types whose cells are read from the row's subject when the rows are loaded, never
/// stored: a lookup of one of its fields, or a plugin's queryable field on it.
pub fn subject_derived(kind: &str) -> bool {
    matches!(kind, "lookup" | "pluginField")
}

/// A plugin's queryable field on the row's subject (`plugin_fields`, plugins.md §2.8), config
/// `{key: "<plugin id>#<field>"}`. Read-only here: the plugin writes the field. Numbers and
/// checkboxes sort as such, lists by their text; filters work on the value as for a lookup.
struct PluginField;
impl ColumnType for PluginField {
    fn editable(&self) -> bool {
        false
    }
    fn convert(&self, _: &Json, _: &str, _: &Json) -> Option<Json> {
        None
    }
    fn valid(&self, _: &Json, _: &Json) -> bool {
        true
    }
    fn sort_key(&self, value: &Json, config: &Json) -> SortKey {
        match value {
            Json::Array(items) if !items.is_empty() => SortKey::Text(self.text(value, config).to_lowercase()),
            Json::Object(_) => SortKey::Text(value.to_string().to_lowercase()),
            _ => basic_key(value),
        }
    }
    fn text(&self, value: &Json, _: &Json) -> String {
        match value {
            Json::Null => String::new(),
            Json::String(s) => s.clone(),
            Json::Array(items) => items.iter().map(|v| v.as_str().map(str::to_string).unwrap_or_else(|| v.to_string())).collect::<Vec<_>>().join(", "),
            v => v.to_string(),
        }
    }
    fn group(&self, value: &Json, config: &Json) -> Json {
        match value {
            Json::Array(_) | Json::Object(_) => Json::String(self.text(value, config)),
            v => v.clone(),
        }
    }
    fn operators(&self) -> &'static [&'static str] {
        &["is", "isNot", "empty", "notEmpty", "contains", "greater", "less"]
    }
}

struct Rollup;
impl ColumnType for Rollup {
    fn editable(&self) -> bool {
        false
    }
    fn convert(&self, _: &Json, _: &str, _: &Json) -> Option<Json> {
        None
    }
    fn valid(&self, value: &Json, config: &Json) -> bool {
        if matches!(
            config.get("fn").and_then(Json::as_str),
            Some("earliest" | "latest")
        ) {
            Date.valid(value, config)
        } else {
            value.is_null() || value.is_number()
        }
    }
    fn sort_key(&self, value: &Json, config: &Json) -> SortKey {
        if matches!(
            config.get("fn").and_then(Json::as_str),
            Some("earliest" | "latest")
        ) {
            Date.sort_key(value, config)
        } else if let (Some(done), Some(total)) = (
            value.get("done").and_then(Json::as_f64),
            value.get("total").and_then(Json::as_f64),
        ) {
            if total > 0.0 {
                SortKey::Number(done / total)
            } else {
                SortKey::Null
            }
        } else {
            basic_key(value)
        }
    }
    fn operators(&self) -> &'static [&'static str] {
        ORDERED
    }
}

struct Formula;
impl ColumnType for Formula {
    fn editable(&self) -> bool {
        false
    }
    fn convert(&self, _: &Json, _: &str, _: &Json) -> Option<Json> {
        None
    }
    fn valid(&self, value: &Json, _: &Json) -> bool {
        value.is_null() || value.is_string() || value.is_number() || value.is_boolean()
    }
    fn sort_key(&self, value: &Json, _: &Json) -> SortKey {
        if value.is_object() || value.is_array() {
            SortKey::Null
        } else {
            basic_key(value)
        }
    }
    fn operators(&self) -> &'static [&'static str] {
        &[
            "is", "isNot", "empty", "notEmpty", "contains", "greater", "less",
        ]
    }
}

struct Relation;
impl ColumnType for Relation {
    fn search_text(
        &self,
        value: &Json,
        _: &Json,
        resolved: &std::collections::HashMap<ItemRef, crate::LinkEnd>,
    ) -> String {
        value
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|v| {
                let item = ItemRef {
                    kind: v.get("kind")?.as_str()?.to_string(),
                    id: v.get("id")?.as_str()?.to_string(),
                    anchor: v.get("anchor").and_then(Json::as_str).map(str::to_string),
                };
                Some(
                    resolved
                        .get(&item)
                        .map(|end| {
                            format!(
                                "{} {}",
                                end.title,
                                end.anchor_label.as_deref().unwrap_or("")
                            )
                        })
                        .unwrap_or(item.id),
                )
            })
            .collect::<Vec<_>>()
            .join(" ")
    }
    fn valid(&self, value: &Json, config: &Json) -> bool {
        value.is_null()
            || value.as_array().is_some_and(|refs| {
                refs.iter().all(|v| {
                    let Ok(item) = serde_json::from_value::<ItemRef>(v.clone()) else {
                        return false;
                    };
                    if item.kind.trim().is_empty()
                        || item.id.trim().is_empty()
                        || item.anchor.as_ref().is_some_and(|a| a.trim().is_empty())
                    {
                        return false;
                    }
                    if let Some(kinds) = config.get("kinds").and_then(Json::as_array) {
                        if !kinds.iter().any(|k| k.as_str() == Some(&item.kind)) {
                            return false;
                        }
                    }
                    if let Some(target) = config.get("targetDatabase").and_then(Json::as_str) {
                        if item.kind != "record"
                            || item.id != target
                            || !item
                                .anchor
                                .as_deref()
                                .is_some_and(|a| a.starts_with("row:") && a.len() > 4)
                        {
                            return false;
                        }
                    }
                    true
                })
            })
    }
}
struct Lookup;
impl ColumnType for Lookup {
    fn convert(&self, _: &Json, _: &str, _: &Json) -> Option<Json> {
        None
    }
    fn editable(&self) -> bool {
        false
    }
    fn valid(&self, _: &Json, _: &Json) -> bool {
        true
    }
    fn operators(&self) -> &'static [&'static str] {
        &[
            "is", "isNot", "empty", "notEmpty", "contains", "greater", "less",
        ]
    }
}

/// The largest cell a plugin column takes, as compact JSON.
pub const PLUGIN_CELL_MAX_BYTES: usize = 16 * 1024;

/// A plugin's column type (`contributes.columnTypes`, plugins.md §2.6), config
/// `{plugin, type, title, value, sortPath?}`. The cell is JSON of the plugin's declared shape
/// (`value`, a JSON Schema checked on every write, at most 16 KB), never a new SQL column.
/// `sortPath` (`$.a.b`) picks what sorts, filters and groups; without it the value's text
/// does. The plugin draws the cell; the store keeps the JSON whether the plugin is on or off.
struct PluginValue;
impl PluginValue {
    /// The value at `sortPath`, or the whole value; `None` when the path is absent.
    fn key<'a>(v: &'a Json, config: &Json) -> Option<&'a Json> {
        match config.get("sortPath").and_then(Json::as_str) {
            Some(path) => path
                .strip_prefix('$')
                .unwrap_or(path)
                .split('.')
                .filter(|part| !part.is_empty())
                .try_fold(v, |at, part| at.get(part)),
            None => Some(v),
        }
    }
}
impl ColumnType for PluginValue {
    fn valid(&self, v: &Json, config: &Json) -> bool {
        if v.is_null() {
            return true;
        }
        if serde_json::to_vec(v).map_or(true, |b| b.len() > PLUGIN_CELL_MAX_BYTES) {
            return false;
        }
        match config.get("value") {
            Some(schema) if schema.is_object() => crate::plugin_data::schema_check::violation(schema, v).is_none(),
            _ => true,
        }
    }
    fn valid_filter(&self, op: &str, value: &Json, _: &Json) -> bool {
        // Filters compare against the sort key, a scalar.
        matches!(op, "empty" | "notEmpty") || value.is_null() || value.is_string() || value.is_number() || value.is_boolean()
    }
    fn sort_key(&self, v: &Json, config: &Json) -> SortKey {
        match Self::key(v, config) {
            None => SortKey::Null,
            Some(Json::Number(n)) => SortKey::Number(n.as_f64().unwrap_or(0.0)),
            Some(Json::Bool(b)) => SortKey::Bool(*b),
            Some(other) => basic_key(&Json::String(self.text(other, &Json::Null))),
        }
    }
    fn matches(&self, value: &Json, op: &str, expected: &Json, config: &Json) -> bool {
        let blank = Self::key(value, config).is_none_or(empty);
        let order = || self.sort_key(value, config).compare(&basic_key(expected));
        match op {
            "empty" => blank,
            "notEmpty" => !blank,
            "is" => !blank && order() == Ordering::Equal,
            "isNot" => blank || order() != Ordering::Equal,
            "greater" => !blank && order() == Ordering::Greater,
            "less" => !blank && order() == Ordering::Less,
            "contains" => !blank && self.text(value, config).to_lowercase().contains(&self.text(expected, &Json::Null).to_lowercase()),
            _ => false,
        }
    }
    fn group(&self, v: &Json, config: &Json) -> Json {
        match Self::key(v, config) {
            None | Some(Json::Null) => Json::Null,
            Some(key) if key.is_string() || key.is_number() || key.is_boolean() => key.clone(),
            Some(_) => Json::String(self.text(v, config)),
        }
    }
    fn text(&self, v: &Json, config: &Json) -> String {
        match Self::key(v, config) {
            None | Some(Json::Null) => String::new(),
            Some(Json::String(s)) => s.clone(),
            Some(other) => other.to_string(),
        }
    }
    fn operators(&self) -> &'static [&'static str] {
        &["is", "isNot", "empty", "notEmpty", "contains", "greater", "less"]
    }
    fn convert(&self, v: &Json, _: &str, config: &Json) -> Option<Json> {
        if self.valid(v, config) {
            return Some(v.clone());
        }
        // Text holding JSON (a plugin cell turned to text and back) returns when it fits.
        let parsed: Json = serde_json::from_str(v.as_str()?).ok()?;
        self.valid(&parsed, config).then_some(parsed)
    }
}
