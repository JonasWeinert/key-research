//! Update selected BibTeX entries without rewriting unrelated text or unsaved edits.
use crate::bibtex::parse_spans;
use std::collections::{HashMap, HashSet};
pub fn upsert(existing: &str, incoming: &str) -> Result<String, String> {
    if existing.len() > 6 * 1024 * 1024 || incoming.len() > 1024 * 1024 {
        return Err("Bibliography is too large for an inline update".into());
    }
    let (entries, spans, warnings, _) = parse_spans(existing, &|_, _| {});
    if !warnings.is_empty() {
        return Err("The bibliography has malformed entries; repair it before updating".into());
    }
    let (added, places, warnings, _) = parse_spans(incoming, &|_, _| {});
    if added.is_empty() || added.len() > 128 || !warnings.is_empty() {
        return Err("Key returned invalid BibTeX entries".into());
    }
    let mut replacements = HashMap::new();
    for (entry, span) in added.iter().zip(&places) {
        if replacements
            .insert(entry.key.as_str(), &incoming[span.start..span.end])
            .is_some()
        {
            return Err("Incoming BibTeX contains duplicate keys".into());
        }
    }
    let mut seen = HashSet::new();
    let mut edits = Vec::new();
    for (entry, span) in entries.iter().zip(spans) {
        if let Some(replacement) = replacements.get(entry.key.as_str()) {
            edits.push((
                span.start,
                span.end,
                if seen.insert(entry.key.as_str()) {
                    *replacement
                } else {
                    ""
                },
            ));
        }
    }
    let mut result = existing.to_owned();
    for (start, end, replacement) in edits.into_iter().rev() {
        result.replace_range(start..end, replacement);
    }
    let newline = if existing.contains("\r\n") {
        "\r\n"
    } else {
        "\n"
    };
    for entry in &added {
        if seen.contains(entry.key.as_str()) {
            continue;
        }
        if !result.is_empty() {
            if !result.ends_with('\n') {
                result.push_str(newline);
            }
            result.push_str(newline);
        }
        result.push_str(replacements[entry.key.as_str()]);
        result.push_str(newline);
    }
    Ok(result)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn preserves_unsaved_text_comments_macros_and_nested_values() {
        let existing = "% unsaved note\r\n@string{journal = {Journal}}\r\n@article{old, title={Keep {nested} text}, journal=journal}\r\n@article{doe, title={Old}}\r\n% tail\r\n";
        let incoming =
            "@article{doe, title={New {evidence}}, year=2024}\n@book{lee, title={Another work}}";
        let next = upsert(existing, incoming).unwrap();
        assert!(next.starts_with("% unsaved note\r\n@string{journal = {Journal}}\r\n@article{old, title={Keep {nested} text}, journal=journal}\r\n"));
        assert!(next.contains("@article{doe, title={New {evidence}}, year=2024}"));
        assert!(next.contains("% tail\r\n"));
        assert!(next.contains("@book{lee"));
        assert_eq!(upsert(&next, incoming).unwrap(), next);
    }
    #[test]
    fn replaces_duplicate_existing_keys_once_and_refuses_malformed_input() {
        let next = upsert(
            "@article{x,title={One}}\n% between\n@book{x,title={Two}}",
            "@article{x,title={New}}",
        )
        .unwrap();
        assert_eq!(next.matches("@article{x").count(), 1);
        assert!(!next.contains("@book{x"));
        assert!(next.contains("% between"));
        assert!(upsert("@article{x,title={unclosed", "@article{x,title={New}}").is_err());
        assert!(upsert("", "@article{x,title={One}}\n@article{x,title={Two}}").is_err());
        assert!(upsert("", "no bibliography").is_err());
    }
}
