use super::Builder;
use crate::{
    html_dom::{Dom, ROOT},
    normalize,
};
use regex::Regex;
use std::{collections::BTreeSet, sync::LazyLock};
static ARXIV: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)(?:arxiv\s*:\s*|arxiv\.org/(?:abs|pdf)/)([a-z-]+/\d{7}|\d{4}\.\d{4,5})(?:v\d+)?",
    )
    .unwrap()
});
static PMID: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)(?:PMID\s*:\s*|pubmed\.ncbi\.nlm\.nih\.gov/)(\d{1,9})\b").unwrap()
});
static ISBN: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)ISBN(?:-1[03])?\s*:?\s*([\dX][\dX -]{8,24}[\dX])").unwrap());

fn visible(dom: &Dom) -> String {
    let mut out = Vec::new();
    let mut stack = vec![ROOT];
    while let Some(id) = stack.pop() {
        let n = &dom.nodes[id];
        if n.tag.is_empty() {
            out.push(n.text.as_str());
            continue;
        }
        if matches!(
            n.tag.as_str(),
            "head" | "script" | "style" | "nav" | "footer" | "template" | "noscript"
        ) || dom.attr(id, "role") == Some("doc-bibliography")
            || ["references", "bibliography", "ref-list"]
                .iter()
                .any(|s| dom.id(id).eq_ignore_ascii_case(s) || dom.has_class(id, s))
        {
            continue;
        }
        stack.extend(n.children.iter().rev());
    }
    out.join("\n")
}
fn unique<I: Iterator<Item = String>>(values: I) -> Option<String> {
    let values: BTreeSet<_> = values.collect();
    (values.len() == 1).then(|| values.into_iter().next().unwrap())
}
pub(super) fn extract(dom: &Dom, url: &str, b: &mut Builder) {
    // Normalize explicit metadata, dropping malformed IDs rather than treating them as evidence.
    for (key, normalizer) in [
        ("doi", normalize::doi as fn(&str) -> Option<String>),
        ("arxivId", normalize::arxiv),
        ("pmid", normalize::pmid),
        ("isbn", normalize::isbn),
    ] {
        if let Some((rank, value)) = b.fields.get(key).cloned() {
            b.fields.remove(key);
            if let Some(value) = value.as_str().and_then(normalizer) {
                b.put(key, value, rank);
            }
        }
    }
    if let Some(doi) = normalize::doi(url) {
        b.put("doi", doi, 85);
    }
    let visible = visible(dom);
    for (re, key, normalizer) in [
        (
            &*ARXIV,
            "arxivId",
            normalize::arxiv as fn(&str) -> Option<String>,
        ),
        (&*PMID, "pmid", normalize::pmid),
        (&*ISBN, "isbn", normalize::isbn),
    ] {
        if let Some(id) = re.captures(url).and_then(|c| normalizer(&c[1])) {
            b.put(key, id, 85);
        }
        if let Some(id) = unique(re.captures_iter(&visible).filter_map(|c| normalizer(&c[1]))) {
            b.put(key, id, 95);
        }
    }
    // Several distinct DOIs on a page are ambiguous; do not identify it by the first one.
    if let Some(doi) = unique(
        crate::identify::find_dois(&visible)
            .into_iter()
            .map(|h| h.doi),
    ) {
        b.put("doi", doi, 95);
    }
}
