use regex::Regex;
use std::sync::LazyLock;
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct Date {
    pub year: u16,
    pub month: Option<u8>,
    pub day: Option<u8>,
}
static NUMERIC: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^(\d{4})(?:[-/.](\d{1,2})(?:[-/.](\d{1,2}))?)?(?:$|[T\s])").unwrap()
});
static WORDS: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(?:(\d{4})\s+([a-z]+)\s+(\d{1,2})|(\d{1,2})\s+([a-z]+)\s+(\d{4})|([a-z]+)\s+(\d{1,2}),?\s+(\d{4}))\b").unwrap()
});
/// A parsed date as ISO 8601 at its own precision: "2021", "2021-08" or "2021-08-03".
pub(super) fn iso(date: Date) -> String {
    match (date.month, date.day) {
        (Some(m), Some(d)) => format!("{:04}-{:02}-{:02}", date.year, m, d),
        (Some(m), None) => format!("{:04}-{:02}", date.year, m),
        _ => format!("{:04}", date.year),
    }
}
pub(super) fn parse(raw: &str) -> Option<Date> {
    let raw = raw.trim();
    let date = if let Some(c) = NUMERIC.captures(raw) {
        Date {
            year: c[1].parse().ok()?,
            month: c.get(2).and_then(|m| m.as_str().parse().ok()),
            day: c.get(3).and_then(|m| m.as_str().parse().ok()),
        }
    } else if let Some(c) = WORDS.captures(raw) {
        let (y, m, d) = if c.get(1).is_some() {
            (&c[1], &c[2], &c[3])
        } else if c.get(4).is_some() {
            (&c[6], &c[5], &c[4])
        } else {
            (&c[9], &c[7], &c[8])
        };
        let month = [
            "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec",
        ]
        .iter()
        .position(|s| m.to_ascii_lowercase().starts_with(s))? as u8
            + 1;
        Date {
            year: y.parse().ok()?,
            month: Some(month),
            day: Some(d.parse().ok()?),
        }
    } else if raw.len() == 8 && raw.bytes().all(|b| b.is_ascii_digit()) {
        Date {
            year: raw[..4].parse().ok()?,
            month: Some(raw[4..6].parse().ok()?),
            day: Some(raw[6..].parse().ok()?),
        }
    } else {
        return None;
    };
    if !(1000..=2999).contains(&date.year) || date.month.is_some_and(|m| !(1..=12).contains(&m)) {
        return None;
    }
    if let Some(day) = date.day {
        let max = match date.month? {
            2 => {
                if date.year % 400 == 0 || (date.year % 4 == 0 && date.year % 100 != 0) {
                    29
                } else {
                    28
                }
            }
            4 | 6 | 9 | 11 => 30,
            _ => 31,
        };
        if day == 0 || day > max {
            return None;
        }
    }
    Some(date)
}
pub(super) fn refines(old: &str, new: &str) -> bool {
    let (Some(a), Some(b)) = (parse(old), parse(new)) else {
        return false;
    };
    a.year == b.year
        && (a.month.is_none() || a.month == b.month)
        && (a.day.is_none() || a.day == b.day)
        && (a.month.is_none() && b.month.is_some() || a.day.is_none() && b.day.is_some())
}
