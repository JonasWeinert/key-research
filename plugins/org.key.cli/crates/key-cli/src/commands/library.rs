//! Library commands: search, add, open, cite, bib, collections, tags and notes.

use crate::cli::{
    Add, BibCommand, Cite, CiteFormat, CollectionsCommand, NotesCommand, Open, Read, Search,
    SearchMode, TagsCommand,
};
use crate::error::{Class, CliError, Result};
use crate::output::{Output, Style, truncate};
use crate::{Ctx, read_stdin};
use regex::Regex;
use serde_json::{Map, Value, json};
use std::path::Path;

// ---------------------------------------------------------------------------------------------
// Shared helpers

/// "Narang", "Narang & Lee", "Narang et al." from a Source's creators.
pub fn authors_short(source: &Value) -> String {
    let names = author_names(source, true);
    match names.as_slice() {
        [] => String::new(),
        [one] => one.clone(),
        [a, b] => format!("{a} & {b}"),
        [first, ..] => format!("{first} et al."),
    }
}

/// Creator names: family names only (short) or "Family, Given".
pub fn author_names(source: &Value, short: bool) -> Vec<String> {
    let creators = source["creators"].as_array().cloned().unwrap_or_default();
    creators
        .iter()
        .filter(|c| c["role"].as_str().is_none_or(|r| r == "author"))
        .filter_map(|c| {
            if let Some(literal) = c["literal"].as_str().filter(|s| !s.is_empty()) {
                return Some(literal.to_string());
            }
            let family = c["family"].as_str().unwrap_or_default();
            let given = c["given"].as_str().unwrap_or_default();
            match (family.is_empty(), given.is_empty(), short) {
                (true, true, _) => None,
                (false, _, true) | (false, true, false) => Some(family.to_string()),
                (true, false, _) => Some(given.to_string()),
                (false, false, false) => Some(format!("{family}, {given}")),
            }
        })
        .collect()
}

/// The stable `--json` record for a source in lists.
pub fn source_json(source: &Value) -> Value {
    json!({
        "id": source["id"],
        "title": source["title"].as_str().unwrap_or_default(),
        "authors": author_names(source, false),
        "year": source["year"],
        "type": source["itemType"],
        "kind": source["kind"],
        "venue": source["containerTitle"],
        "doi": source["doi"],
    })
}

fn year_text(value: &Value) -> String {
    value.as_i64().map(|y| y.to_string()).unwrap_or_default()
}

/// Search snippets mark matches as [[word]]; bold them on a terminal, drop the marks otherwise.
pub fn snippet(out: &Output, text: &str) -> String {
    let marks = Regex::new(r"\[\[(.*?)\]\]").unwrap();
    marks
        .replace_all(text, |c: &regex::Captures| out.paint(Style::Bold, &c[1]))
        .replace('\n', " ")
}

/// Parses `2019`, `2015-2020`, `2015-` and `-2010`.
pub fn parse_years(text: &str) -> Result<(Option<i64>, Option<i64>)> {
    let bad = || {
        CliError::usage(format!(
            "--year takes 2019, 2015-2020, 2015- or -2010, not `{text}`"
        ))
    };
    let year = |s: &str| -> Result<Option<i64>> {
        if s.trim().is_empty() {
            Ok(None)
        } else {
            s.trim().parse().map(Some).map_err(|_| bad())
        }
    };
    match text.split_once(['-', '–']) {
        Some((from, to)) => {
            let range = (year(from)?, year(to)?);
            if range == (None, None) {
                return Err(bad());
            }
            Ok(range)
        }
        None => {
            let y = year(text)?.ok_or_else(bad)?;
            Ok((Some(y), Some(y)))
        }
    }
}

#[derive(Clone, Debug)]
pub struct Collection {
    pub id: String,
    pub name: String,
    pub parent: Option<String>,
    pub path: String,
    pub depth: usize,
}

/// Collections in tree order with their paths ("Thesis/Chapter 1").
pub fn collection_tree(list: &Value) -> Vec<Collection> {
    let items: Vec<(String, String, Option<String>)> = list
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|c| {
            Some((
                c["id"].as_str()?.to_string(),
                c["name"].as_str().unwrap_or_default().to_string(),
                c["parentId"].as_str().map(str::to_string),
            ))
        })
        .collect();
    let ids: Vec<&String> = items.iter().map(|(id, _, _)| id).collect();
    let mut out = Vec::new();
    fn visit(
        parent: Option<&str>,
        prefix: &str,
        depth: usize,
        items: &[(String, String, Option<String>)],
        ids: &[&String],
        out: &mut Vec<Collection>,
    ) {
        for (id, name, p) in items {
            // Orphans (parent missing) show at the root.
            let at_root = p.as_ref().is_none_or(|p| !ids.contains(&p));
            let here = match parent {
                None => at_root,
                Some(parent) => p.as_deref() == Some(parent),
            };
            if here && depth < 32 {
                let path = if prefix.is_empty() {
                    name.clone()
                } else {
                    format!("{prefix}/{name}")
                };
                out.push(Collection {
                    id: id.clone(),
                    name: name.clone(),
                    parent: p.clone(),
                    path: path.clone(),
                    depth,
                });
                visit(Some(id), &path, depth + 1, items, ids, out);
            }
        }
    }
    visit(None, "", 0, &items, &ids, &mut out);
    out
}

/// Finds a collection by id, name or path (case-insensitive).
pub fn find_collection(tree: &[Collection], wanted: &str) -> Result<Collection> {
    if let Some(found) = tree.iter().find(|c| c.id == wanted) {
        return Ok(found.clone());
    }
    let by_path: Vec<&Collection> = tree
        .iter()
        .filter(|c| c.path.eq_ignore_ascii_case(wanted))
        .collect();
    let by_name: Vec<&Collection> = tree
        .iter()
        .filter(|c| c.name.eq_ignore_ascii_case(wanted))
        .collect();
    let matches = if by_path.len() == 1 { by_path } else { by_name };
    match matches.as_slice() {
        [one] => Ok((*one).clone()),
        [] => Err(
            CliError::not_found("unknown_collection", format!("No collection `{wanted}`"))
                .hint("`key collections` lists them."),
        ),
        many => {
            let paths: Vec<&str> = many.iter().map(|c| c.path.as_str()).collect();
            Err(CliError::usage(format!(
                "Several collections are called `{wanted}`: {}",
                paths.join(", ")
            ))
            .hint("Name it by path (Parent/Child) or id."))
        }
    }
}

fn collection(ctx: &mut Ctx, wanted: &str) -> Result<Collection> {
    let list = ctx.call("library.collection.list", json!({}))?;
    find_collection(&collection_tree(&list), wanted)
}

fn join_text(words: &[String]) -> Result<String> {
    if words.len() == 1 && words[0] == "-" {
        read_stdin()
    } else {
        Ok(words.join(" "))
    }
}

fn copy_to_clipboard(text: &str) -> Result<()> {
    use std::io::Write;
    let mut child = std::process::Command::new("/usr/bin/pbcopy")
        .stdin(std::process::Stdio::piped())
        .spawn()
        .map_err(|e| CliError::failure(format!("Couldn't reach the clipboard: {e}")))?;
    child.stdin.take().unwrap().write_all(text.as_bytes())?;
    child.wait()?;
    Ok(())
}

// ---------------------------------------------------------------------------------------------
// search

pub fn search_params(args: &Search, collection_id: Option<String>) -> Result<Value> {
    let mut params = json!({ "text": args.query.join(" "), "limit": args.limit, "passagesPerSource": if args.passages { 1 } else { 0 } });
    if let Some(mode) = args.mode {
        params["mode"] = json!(match mode {
            SearchMode::Keyword => "keyword",
            SearchMode::Semantic => "semantic",
            SearchMode::Hybrid => "hybrid",
        });
    }
    if let Some(t) = &args.item_type {
        params["itemType"] = json!(t);
    }
    if let Some(k) = &args.kind {
        params["kind"] = json!(k);
    }
    if let Some(c) = collection_id {
        params["collectionId"] = json!(c);
    }
    if let Some(tag) = &args.tag {
        params["tag"] = json!(tag);
    }
    if let Some(year) = &args.year {
        let (from, to) = parse_years(year)?;
        params["yearFrom"] = json!(from);
        params["yearTo"] = json!(to);
    }
    if let Some(author) = &args.author {
        params["filters"] = json!([{ "field": "creator", "value": author, "op": "contains" }]);
    }
    Ok(params)
}

/// The stable `--json` shape of a search.
pub fn search_json(query: &str, result: &Value) -> Value {
    let results: Vec<Value> = result["hits"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|hit| {
            let source = if hit["source"].is_object() { hit["source"].clone() } else { json!({"id": hit["sourceId"], "title": hit["title"]}) };
            let mut record = source_json(&source);
            record["id"] = hit["sourceId"].clone();
            record["score"] = hit["score"].clone();
            let passage = hit["passages"].as_array().and_then(|p| p.first()).map(|p| json!({"text": p["snippet"].as_str().or(p["text"].as_str()).map(|t| t.replace("[[", "").replace("]]", "")), "page": p["page"]}));
            record["passage"] = passage.unwrap_or(Value::Null);
            record
        })
        .collect();
    json!({ "query": query, "count": results.len(), "results": results })
}

pub fn search(ctx: &mut Ctx, args: Search) -> Result<()> {
    let collection_id = match &args.collection {
        Some(c) => Some(collection(ctx, c)?.id),
        None => None,
    };
    let params = search_params(&args, collection_id)?;
    let result = ctx.call("library.source.search", params)?;
    let shaped = search_json(&args.query.join(" "), &result);
    ctx.out.json(&shaped);
    let results = shaped["results"].as_array().cloned().unwrap_or_default();
    if !ctx.out.human() {
        return Ok(());
    }
    if results.is_empty() {
        ctx.out.line("No matches.");
        return Ok(());
    }
    print!("{}", search_text(&ctx.out, &result, args.passages));
    Ok(())
}

pub fn search_text(out: &Output, result: &Value, passages: bool) -> String {
    let hits = result["hits"].as_array().cloned().unwrap_or_default();
    if !passages {
        let rows: Vec<Vec<String>> = hits
            .iter()
            .map(|hit| {
                let source = &hit["source"];
                vec![
                    hit["sourceId"].as_str().unwrap_or_default().to_string(),
                    year_text(&source["year"]),
                    authors_short(source),
                    hit["title"]
                        .as_str()
                        .or(source["title"].as_str())
                        .unwrap_or_default()
                        .to_string(),
                ]
            })
            .collect();
        return out.render_table(&["ID", "YEAR", "AUTHORS", "TITLE"], &rows);
    }
    let mut text = String::new();
    for hit in &hits {
        let source = &hit["source"];
        let title = hit["title"]
            .as_str()
            .or(source["title"].as_str())
            .unwrap_or_default();
        let year = year_text(&source["year"]);
        text.push_str(&format!(
            "{}{}\n",
            out.paint(Style::Bold, title),
            if year.is_empty() {
                String::new()
            } else {
                format!(" ({year})")
            }
        ));
        let facts: Vec<String> = [
            authors_short(source),
            source["containerTitle"]
                .as_str()
                .unwrap_or_default()
                .to_string(),
            hit["sourceId"].as_str().unwrap_or_default().to_string(),
        ]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect();
        text.push_str(&format!(
            "  {}\n",
            out.paint(Style::Dim, &facts.join(" · "))
        ));
        if let Some(passage) = hit["passages"].as_array().and_then(|p| p.first()) {
            let body = passage["snippet"]
                .as_str()
                .or(passage["text"].as_str())
                .unwrap_or_default();
            let page = passage["page"]
                .as_i64()
                .map(|p| format!(" (p. {})", p + 1))
                .unwrap_or_default();
            let width = if out.tty {
                out.width.saturating_sub(6).max(40)
            } else {
                usize::MAX
            };
            text.push_str(&format!(
                "  “{}”{page}\n",
                truncate(&snippet(out, body), width)
            ));
        }
        text.push('\n');
    }
    text
}

// ---------------------------------------------------------------------------------------------
// add

#[derive(Clone, Debug, PartialEq)]
pub enum Input {
    Doi(String),
    Arxiv(String),
    Isbn(String),
    Url(String),
    File(String),
}

fn isbn_valid(digits: &str) -> bool {
    let chars: Vec<char> = digits.chars().collect();
    match chars.len() {
        10 => {
            let sum: Option<u32> = chars
                .iter()
                .enumerate()
                .map(|(i, c)| {
                    if i == 9 && (*c == 'X' || *c == 'x') {
                        Some(10)
                    } else {
                        c.to_digit(10).map(|d| d * (10 - i as u32))
                    }
                })
                .sum();
            sum.is_some_and(|s| s % 11 == 0)
        }
        13 => {
            let sum: Option<u32> = chars
                .iter()
                .enumerate()
                .map(|(i, c)| c.to_digit(10).map(|d| if i % 2 == 0 { d } else { d * 3 }))
                .sum();
            sum.is_some_and(|s| s % 10 == 0)
        }
        _ => false,
    }
}

/// Tells what an argument to `key add` is.
pub fn classify(raw: &str) -> Result<Input> {
    let text = raw.trim();
    let doi =
        Regex::new(r"(?i)^(?:doi:\s*|https?://(?:dx\.)?doi\.org/)?(10\.\d{4,9}/\S+)$").unwrap();
    if let Some(c) = doi.captures(text) {
        let doi = c[1].trim_end_matches(['.', ',']).to_string();
        // arXiv's own DOIs are arXiv works.
        if let Some(id) = doi.to_lowercase().strip_prefix("10.48550/arxiv.") {
            return Ok(Input::Arxiv(id.to_string()));
        }
        return Ok(Input::Doi(doi));
    }
    let arxiv = Regex::new(r"(?i)^(?:arxiv:\s*|https?://(?:www\.)?arxiv\.org/(?:abs|pdf)/)?(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+(?:\.[a-z]{2})?/\d{7}(?:v\d+)?)(?:\.pdf)?$").unwrap();
    if let Some(c) = arxiv.captures(text) {
        return Ok(Input::Arxiv(c[1].to_string()));
    }
    let isbn_text = text
        .strip_prefix("isbn:")
        .or_else(|| text.strip_prefix("ISBN:"))
        .or_else(|| text.strip_prefix("ISBN "))
        .unwrap_or(text)
        .trim();
    let digits: String = isbn_text
        .chars()
        .filter(|c| !matches!(c, '-' | ' '))
        .collect();
    if isbn_text
        .chars()
        .all(|c| c.is_ascii_digit() || matches!(c, '-' | ' ' | 'X' | 'x'))
        && isbn_valid(&digits)
    {
        return Ok(Input::Isbn(digits.to_uppercase()));
    }
    if text.starts_with("http://") || text.starts_with("https://") {
        return Ok(Input::Url(text.to_string()));
    }
    let path = Path::new(text);
    if path.exists() {
        if !path.is_file() {
            return Err(CliError::usage(format!(
                "`{text}` is a folder; add the files in it"
            )));
        }
        let absolute = std::fs::canonicalize(path)?;
        return Ok(Input::File(absolute.to_string_lossy().to_string()));
    }
    Err(CliError::usage(format!("Can't tell what `{raw}` is"))
        .hint("Give a DOI, an arXiv id, an ISBN, a web address, or a file that exists."))
}

/// A candidate work for library.source.ingest from a scholarly lookup.
pub fn candidate_from_lookup(input: &Input, found: &Value) -> Value {
    let mut candidate = json!({ "kind": "reference", "itemType": if matches!(input, Input::Isbn(_)) { "book" } else { "article" } });
    let fields = [
        ("title", "title"),
        ("year", "year"),
        ("doi", "doi"),
        ("containerTitle", "journal"),
        ("containerShort", "journalShort"),
        ("abstract", "abstractText"),
        ("url", "landingUrl"),
        // A book's lookup (Open Library) adds its own fields.
        ("publisher", "publisher"),
        ("place", "place"),
    ];
    for (to, from) in fields {
        if !found[from].is_null() {
            candidate[to] = found[from].clone();
        }
    }
    if let Some(authors) = found["authors"].as_array().filter(|a| !a.is_empty()) {
        candidate["authors"] = json!(authors);
    }
    match input {
        Input::Doi(doi) if candidate["doi"].is_null() => candidate["doi"] = json!(doi),
        Input::Arxiv(id) => {
            candidate["arxivId"] = json!(id);
            if candidate["doi"].is_null() {
                candidate["doi"] = json!(format!("10.48550/arXiv.{id}"));
            }
            if candidate["containerTitle"].is_null() {
                candidate["itemType"] = json!("article");
            }
        }
        // The lookup's ISBN-13 when it has one, else the ISBN as given.
        Input::Isbn(isbn) if found["isbn"].as_str().is_none_or(str::is_empty) => {
            candidate["isbn"] = json!(isbn)
        }
        Input::Isbn(_) => candidate["isbn"] = found["isbn"].clone(),
        _ => {}
    }
    candidate
}

fn bare_candidate(input: &Input) -> Value {
    match input {
        Input::Doi(doi) => {
            json!({"kind": "reference", "itemType": "article", "doi": doi, "title": doi})
        }
        Input::Arxiv(id) => {
            json!({"kind": "reference", "itemType": "article", "arxivId": id, "doi": format!("10.48550/arXiv.{id}"), "title": format!("arXiv:{id}")})
        }
        Input::Isbn(isbn) => {
            json!({"kind": "reference", "itemType": "book", "isbn": isbn, "title": format!("ISBN {isbn}")})
        }
        _ => json!({"kind": "reference"}),
    }
}

fn lookup_resource(input: &Input) -> String {
    match input {
        Input::Doi(doi) => doi.clone(),
        Input::Arxiv(id) => format!("10.48550/arXiv.{id}"),
        Input::Isbn(isbn) => format!("ISBN {isbn}"),
        Input::Url(url) | Input::File(url) => url.clone(),
    }
}

/// What `library.import.files` answers for one file: `[{ id, hash, title, existing? }]`
/// (`existing` when the library had the file already). The record `key add` reports, and the
/// ids to tag.
fn file_record(raw: &str, result: &Value) -> (Value, Vec<String>) {
    let first = result.as_array().and_then(|items| items.first()).cloned().unwrap_or(Value::Null);
    let ids: Vec<String> = result
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|item| item["id"].as_str().map(str::to_string))
        .collect();
    let record = json!({
        "input": raw, "id": ids.first(), "title": first["title"].as_str(),
        "state": "library", "existed": first["existing"].as_bool().unwrap_or(false),
    });
    (record, ids)
}

/// What `library.source.importUrl` answers: the new source itself (`{ id, title, kind, … }`).
fn url_record(raw: &str, result: &Value) -> (Value, Vec<String>) {
    let id = result["id"].as_str().map(str::to_string);
    let record = json!({
        "input": raw, "id": id, "title": result["title"].as_str(),
        "state": "library", "existed": false,
    });
    (record, id.into_iter().collect())
}

pub fn add(ctx: &mut Ctx, args: Add) -> Result<()> {
    let collection = match &args.collection {
        Some(c) => Some(collection(ctx, c)?),
        None => None,
    };
    let target = match (&collection, args.inbox) {
        (_, true) => json!({"to": "inbox"}),
        (Some(c), _) => json!({"to": "collection", "collectionId": c.id}),
        (None, _) => json!({"to": "library"}),
    };
    let tags: Vec<String> = args
        .tags
        .iter()
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty())
        .collect();
    let mut added = Vec::new();
    let mut failed = Vec::new();
    for item in &args.items {
        match add_one(
            ctx,
            item,
            &target,
            collection.as_ref(),
            args.no_lookup,
            args.inbox,
        ) {
            Ok((record, ids)) => {
                if !tags.is_empty() && !ids.is_empty() && !args.inbox {
                    ctx.call("library.source.tag", json!({"ids": ids, "add": tags}))?;
                }
                if ctx.out.human() {
                    let verb = if record["existed"].as_bool().unwrap_or(false) {
                        "Already in the library:"
                    } else if args.inbox {
                        "Kept in the Inbox:"
                    } else {
                        "Added"
                    };
                    let title = record["title"].as_str().unwrap_or(item);
                    let id = record["id"]
                        .as_str()
                        .map(|id| ctx.out.paint(Style::Dim, &format!("  {id}")))
                        .unwrap_or_default();
                    ctx.out.success(format!("{verb} “{title}”{id}"));
                }
                added.push(record);
            }
            Err(error)
                if matches!(
                    error.class,
                    Class::Usage | Class::NotFound | Class::Failure | Class::Validation
                ) =>
            {
                if ctx.out.human() {
                    eprintln!(
                        "{} {item}: {}",
                        ctx.out.paint(Style::Red, "✗"),
                        error.message
                    );
                    if let Some(hint) = &error.hint {
                        eprintln!("  {}", ctx.out.paint(Style::Dim, hint));
                    }
                }
                failed.push(json!({"input": item, "error": error.to_json()["error"]}));
            }
            Err(error) => return Err(error),
        }
    }
    ctx.out.json(&json!({"added": added, "failed": failed}));
    if !failed.is_empty() {
        let mut error = CliError::new(
            Class::Failure,
            "reported",
            format!(
                "{} of {} could not be added",
                failed.len(),
                args.items.len()
            ),
        );
        if added.is_empty() && failed.len() == 1 {
            error.class = Class::NotFound;
        }
        return Err(error);
    }
    Ok(())
}

fn add_one(
    ctx: &mut Ctx,
    raw: &str,
    target: &Value,
    collection: Option<&Collection>,
    no_lookup: bool,
    inbox: bool,
) -> Result<(Value, Vec<String>)> {
    let input = classify(raw)?;
    let collection_id = collection.map(|c| json!(c.id)).unwrap_or(Value::Null);
    match &input {
        Input::File(path) => {
            if inbox {
                return Err(CliError::usage(
                    "Files go to the library; leave out --inbox",
                ));
            }
            let result = ctx.call(
                "library.import.files",
                json!({"paths": [path], "collectionId": collection_id}),
            )?;
            Ok(file_record(raw, &result))
        }
        Input::Url(url) => {
            if inbox {
                return Err(CliError::usage(
                    "Web pages go to the library; leave out --inbox",
                ));
            }
            let result = ctx.call(
                "library.source.importUrl",
                json!({"url": url, "collectionId": collection_id}),
            )?;
            Ok(url_record(raw, &result))
        }
        _ => {
            let candidate = if no_lookup {
                bare_candidate(&input)
            } else {
                let found = ctx.call(
                    "library.scholarly.lookup",
                    json!({"resource": lookup_resource(&input)}),
                );
                match found {
                    Ok(found) if found["title"].as_str().is_some_and(|t| !t.is_empty()) => {
                        candidate_from_lookup(&input, &found)
                    }
                    Ok(_) => return Err(CliError::not_found("lookup_failed", "No metadata found")
                        .hint(
                            "Add it as it is with --no-lookup; Key fills in details when it can.",
                        )),
                    Err(error)
                        if error.class == Class::Failure || error.class == Class::NotFound =>
                    {
                        return Err(CliError::not_found(
                            "lookup_failed",
                            format!("Metadata lookup failed: {}", error.message),
                        )
                        .hint("Check the identifier, or add it as it is with --no-lookup."));
                    }
                    Err(error) => return Err(error),
                }
            };
            let result = ctx.call(
                "library.source.ingest",
                json!({
                    "candidate": candidate, "target": target, "match": "auto",
                    "origin": {"kind": "cli", "label": "Command line", "query": raw},
                }),
            )?;
            let state = result["state"].as_str().unwrap_or("library").to_string();
            Ok((
                json!({
                    "input": raw, "id": result["sourceId"].as_str().or(result["itemId"].as_str()),
                    "title": result["source"]["title"].as_str().or(candidate["title"].as_str()),
                    "state": state, "existed": result["existed"].as_bool().unwrap_or(false),
                }),
                result["sourceId"]
                    .as_str()
                    .map(|s| vec![s.to_string()])
                    .unwrap_or_default(),
            ))
        }
    }
}

// ---------------------------------------------------------------------------------------------
// open

/// What `key open` found: the kind of item, its id and title, and the ui.tab.open target.
struct Found {
    kind: &'static str,
    id: String,
    title: String,
    target: Value,
}

/// Reads one item by id with the action that answers null when it is absent.
fn read_item(ctx: &mut Ctx, action: &str, id: &str) -> Result<Value> {
    match ctx.call(action, json!({"id": id})) {
        Err(error) if matches!(error.class, Class::NotFound | Class::Validation) => Ok(Value::Null),
        other => other,
    }
}

/// An id Key made (24 hex digits, or a UUID): never sent to search, which always finds something.
fn looks_like_id(text: &str) -> bool {
    text.len() >= 16 && text.chars().all(|c| c.is_ascii_hexdigit() || c == '-')
}

/// The source an id, or words matching its title, author or text, name.
fn find_source(ctx: &mut Ctx, words: &[String]) -> Result<(String, String)> {
    let text = words.join(" ");
    if words.len() == 1 && !text.contains(' ') {
        let source = read_item(ctx, "library.source.get", &text)?;
        if source.is_object() {
            let id = source["id"].as_str().unwrap_or(&text).to_string();
            return Ok((id, source["title"].as_str().unwrap_or_default().to_string()));
        }
        if looks_like_id(&text) {
            return Err(CliError::not_found("unknown_id", format!("No source `{text}`")));
        }
    }
    let result = ctx.call(
        "library.source.search",
        json!({"text": text, "mode": "keyword", "limit": 1, "passagesPerSource": 0}),
    )?;
    let hit = result["hits"].as_array().and_then(|h| h.first()).cloned().ok_or_else(|| {
        CliError::not_found("no_match", format!("Nothing in the library matches `{text}`"))
    })?;
    let id = hit["sourceId"].as_str().or_else(|| hit["source"]["id"].as_str()).unwrap_or_default().to_string();
    if id.is_empty() {
        return Err(CliError::failure("The source has no id"));
    }
    let title = hit["title"].as_str().or_else(|| hit["source"]["title"].as_str()).unwrap_or_default().to_string();
    Ok((id, title))
}

/// `key read <source> [--pages 2-5]`: the source's text as Key read it, page by page.
pub fn read(ctx: &mut Ctx, args: Read) -> Result<()> {
    let (id, title) = find_source(ctx, &args.target)?;
    let (from, to) = match args.pages.as_deref().map(str::trim) {
        None | Some("") => (None, None),
        Some(range) => {
            let mut parts = range.splitn(2, ['-', '–']);
            let number = |part: Option<&str>| -> Result<Option<i64>> {
                match part.map(str::trim).filter(|p| !p.is_empty()) {
                    None => Ok(None),
                    Some(p) => p.parse::<i64>().map(Some).map_err(|_| CliError::usage(format!("Pages are numbers, such as 3 or 2-5, not `{range}`"))),
                }
            };
            let from = number(parts.next())?;
            let to = if range.contains(['-', '–']) { number(parts.next())? } else { from };
            (from, to)
        }
    };
    let result = ctx.call("library.source.text", json!({"id": id, "fromPage": from, "toPage": to}))?;
    ctx.out.json(&result);
    if !ctx.out.human() {
        return Ok(());
    }
    let shown = result["title"].as_str().filter(|t| !t.is_empty()).unwrap_or(&title).to_string();
    ctx.out.line(ctx.out.paint(Style::Bold, &shown));
    if let Some(note) = result["note"].as_str() {
        ctx.out.note(note);
    }
    for page in result["pages"].as_array().into_iter().flatten() {
        ctx.out.line("");
        ctx.out.line(ctx.out.paint(Style::Dim, &format!("— p. {} —", page["page"])));
        ctx.out.line(page["text"].as_str().unwrap_or_default());
    }
    if let Some(next) = result["nextPage"].as_i64() {
        ctx.out.line("");
        ctx.out.note(format!("More from p. {next}: key read {id} --pages {next}-"));
    }
    Ok(())
}

/// `key context`: the windows of the workspace and what each shows.
pub fn context(ctx: &mut Ctx) -> Result<()> {
    let result = ctx.call_bare("ui.context", json!({}))?;
    ctx.out.json(&result);
    if !ctx.out.human() {
        return Ok(());
    }
    let windows = result["windows"].as_array().cloned().unwrap_or_default();
    if windows.is_empty() {
        ctx.out.line("No Key window is open in this workspace.");
        return Ok(());
    }
    for window in windows {
        let focused = if window["focused"].as_bool().unwrap_or(false) { " (in front)" } else { "" };
        ctx.out.line(ctx.out.paint(Style::Bold, &format!("Window {}{focused}", window["windowId"])));
        for tab in window["tabs"].as_array().into_iter().flatten() {
            let active = window["activeTabId"] == tab["tabId"];
            let title = tab["title"].as_str().filter(|t| !t.is_empty()).unwrap_or("Untitled");
            // The item a tab shows, as `key read` and `key open` take it.
            let item = tab["views"].as_array().into_iter().flatten().find_map(|view| {
                let item = &view["item"];
                Some(format!("{} {}", item["kind"].as_str()?, item["id"].as_str()?))
            });
            let item = item.map(|i| ctx.out.paint(Style::Dim, &format!("  {i}"))).unwrap_or_default();
            ctx.out.line(format!("  {} {title}{item}", if active { "•" } else { " " }));
        }
    }
    Ok(())
}

/// The item an id names: a source, note, canvas or record, in that order.
fn resolve_id(ctx: &mut Ctx, id: &str) -> Result<Option<Found>> {
    let item = |value: &Value| {
        (
            value["id"].as_str().unwrap_or(id).to_string(),
            value["title"].as_str().unwrap_or_default().to_string(),
        )
    };
    let source = read_item(ctx, "library.source.get", id)?;
    if source.is_object() {
        let (id, title) = item(&source);
        return Ok(Some(Found {
            kind: "source",
            target: json!({"section": "source", "sourceId": id, "title": title}),
            id,
            title,
        }));
    }
    let note = read_item(ctx, "note.get", id)?;
    if note.is_object() {
        let (id, title) = item(&note);
        return Ok(Some(Found {
            kind: "note",
            target: json!({"section": "note", "noteId": id, "title": title}),
            id,
            title,
        }));
    }
    let canvas = read_item(ctx, "library.canvas.get", id)?;
    if canvas.is_object() {
        let (id, title) = item(&canvas);
        return Ok(Some(Found {
            kind: "canvas",
            target: json!({"section": "canvas", "canvasId": id, "title": title}),
            id,
            title,
        }));
    }
    let record = read_item(ctx, "library.record.get", id)?;
    if record.is_object() {
        let (id, title) = item(&record);
        return Ok(Some(Found {
            kind: "record",
            target: json!({"section": "record", "recordId": id}),
            id,
            title,
        }));
    }
    Ok(None)
}

pub fn open(ctx: &mut Ctx, args: Open) -> Result<()> {
    let workspace = ctx.workspace()?;
    let text = args.target.join(" ");
    let mut found = None;
    if args.target.len() == 1 && !text.contains(' ') {
        found = resolve_id(ctx, &text)?;
        if found.is_none() && looks_like_id(&text) {
            return Err(CliError::not_found(
                "unknown_id",
                format!("No source, note, canvas or record `{text}`"),
            ));
        }
    }
    let found = match found {
        Some(found) => found,
        None => {
            // Words find the best match by title, author or text; keyword search, so that
            // nothing merely related in meaning is opened.
            let result = ctx.call(
                "library.source.search",
                json!({"text": text, "mode": "keyword", "limit": 1, "passagesPerSource": 0}),
            )?;
            let hit = result["hits"]
                .as_array()
                .and_then(|h| h.first())
                .cloned()
                .ok_or_else(|| {
                    CliError::not_found(
                        "no_match",
                        format!("Nothing in the library matches `{text}`"),
                    )
                })?;
            let source = if hit["source"].is_object() {
                hit["source"].clone()
            } else {
                json!({"id": hit["sourceId"], "title": hit["title"]})
            };
            let id = source["id"]
                .as_str()
                .ok_or_else(|| CliError::failure("The source has no id"))?
                .to_string();
            let title = source["title"].as_str().unwrap_or_default().to_string();
            Found {
                kind: "source",
                target: json!({"section": "source", "sourceId": id, "title": title}),
                id,
                title,
            }
        }
    };
    let Found {
        kind,
        id,
        title,
        mut target,
    } = found;
    if args.read && kind != "source" {
        return Err(CliError::new(
            Class::Usage,
            "not_readable",
            format!("Only a source opens in the reader; `{id}` is a {kind}"),
        ));
    }
    let window = match args.window {
        Some(w) => w,
        None => {
            let context = ctx.call_bare("ui.context", json!({}))?;
            pick_window(&context, &workspace).ok_or_else(|| {
                CliError::new(
                    Class::Conflict,
                    "no_window",
                    "No Key window shows this workspace",
                )
                .hint("Open the workspace in Key, then try again.")
            })?
        }
    };
    if args.read {
        target["read"] = json!(true);
    }
    ctx.call("ui.tab.open", json!({"windowId": window, "target": target}))?;
    ctx.out.json(
        &json!({"opened": {"id": id, "kind": kind, "title": title, "windowId": window, "read": args.read}}),
    );
    ctx.out.success(format!(
        "Opened {}",
        if title.is_empty() { &id } else { &title }
    ));
    Ok(())
}

/// The workspace's focused window, else its first window.
pub fn pick_window(context: &Value, workspace: &str) -> Option<u64> {
    let windows: Vec<&Value> = context["windows"]
        .as_array()?
        .iter()
        .filter(|w| w["workspaceId"].as_str() == Some(workspace))
        .collect();
    windows
        .iter()
        .find(|w| w["focused"] == json!(true))
        .or(windows.first())
        .and_then(|w| w["windowId"].as_u64())
}

// ---------------------------------------------------------------------------------------------
// cite and bib

fn format_name(format: CiteFormat) -> &'static str {
    match format {
        CiteFormat::Text => "text",
        CiteFormat::Html => "html",
        CiteFormat::Bibtex => "bibtex",
        CiteFormat::Biblatex => "biblatex",
        CiteFormat::Ris => "ris",
        CiteFormat::CslJson => "csl-json",
        CiteFormat::KeyLink => "key-link",
    }
}

pub fn cite(ctx: &mut Ctx, args: Cite) -> Result<()> {
    let ids: Vec<String> = args
        .ids
        .iter()
        .flat_map(|i| i.split(','))
        .map(str::trim)
        .filter(|i| !i.is_empty())
        .map(str::to_string)
        .collect();
    let items: Vec<Value> = ids.iter().map(|id| json!({"id": id})).collect();
    let mut style = Value::Null;
    let mut missing = Value::Array(Vec::new());
    let text = match args.format {
        CiteFormat::Text | CiteFormat::Html => {
            let mut params = json!({"style": args.style, "locale": args.locale});
            if args.inline {
                params["citations"] = json!([{ "items": items }]);
                params["bibliography"] = json!(false);
            } else {
                params["ids"] = json!(ids);
                params["bibliography"] = json!(true);
            }
            let result = ctx.call("library.cite.render", params)?;
            style = result["style"]["id"].clone();
            missing = result["missing"].clone();
            let key = format_name(args.format);
            if args.inline {
                result["citations"][0][key]
                    .as_str()
                    .unwrap_or_default()
                    .to_string()
            } else {
                result["bibliography"][key]
                    .as_str()
                    .map(str::to_string)
                    .unwrap_or_else(|| {
                        result["bibliography"]["entries"]
                            .as_array()
                            .into_iter()
                            .flatten()
                            .filter_map(|e| e[key].as_str())
                            .collect::<Vec<_>>()
                            .join("\n")
                    })
            }
        }
        CiteFormat::Bibtex | CiteFormat::Biblatex | CiteFormat::Ris => {
            let result = ctx.call(
                "library.bibliography.copy",
                json!({"format": format_name(args.format), "ids": ids}),
            )?;
            result.as_str().unwrap_or_default().to_string()
        }
        CiteFormat::CslJson => {
            serde_json::to_string_pretty(&ctx.call("library.cite.items", json!({"ids": ids}))?)
                .unwrap()
        }
        CiteFormat::KeyLink => {
            let citations: Vec<Value> = if args.inline {
                vec![json!({"items": items})]
            } else {
                items.iter().map(|i| json!({"items": [i]})).collect()
            };
            let links = ctx.call("library.cite.links", json!({"citations": citations}))?;
            links
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .collect::<Vec<_>>()
                .join("\n")
        }
    };
    let text = text.trim_end().to_string();
    if args.copy {
        copy_to_clipboard(&text)?;
    }
    ctx.out.json(&json!({"format": format_name(args.format), "style": style, "ids": ids, "text": text, "missing": missing, "copied": args.copy}));
    if ctx.out.human() {
        println!("{text}");
        if args.copy {
            ctx.out
                .note(ctx.out.paint(Style::Dim, "Copied to the clipboard."));
        }
    }
    Ok(())
}

pub fn bib(ctx: &mut Ctx, command: BibCommand) -> Result<()> {
    let BibCommand::Export(args) = command;
    let mut scope = Map::new();
    let mut collection_name = None;
    if let Some(c) = &args.collection {
        let found = collection(ctx, c)?;
        scope.insert("collectionId".into(), json!(found.id));
        collection_name = Some(found.path);
    }
    let ids: Vec<String> = args
        .ids
        .iter()
        .map(|i| i.trim().to_string())
        .filter(|i| !i.is_empty())
        .collect();
    if !ids.is_empty() {
        scope.insert("ids".into(), json!(ids));
    }
    let params = json!({"format": args.format, "scope": scope});
    // `exportText` writes nothing, so read-only clients may run it, in every format. The CLI
    // writes the file itself. A Key from before it had that action answers `unknown_action`.
    let result = match ctx
        .call("library.bibliography.exportText", params.clone())
        .or_else(|error| match error.code.as_str() {
            "unknown_action" => ctx.call("library.bibliography.export", params.clone()),
            _ => Err(error),
        }) {
        Ok(result) => result,
        // An older Key, and a read-only client: export can write files, so it is refused;
        // copy reads the same entries in its quick-copy formats.
        Err(error)
            if error.code == "scope_denied"
                && ["bibtex", "biblatex", "ris", "csl-json"].contains(&args.format.as_str()) =>
        {
            let ids = if ids.is_empty() {
                all_source_ids(ctx, scope.get("collectionId").and_then(Value::as_str))?
            } else {
                ids.clone()
            };
            let text = ctx.call(
                "library.bibliography.copy",
                json!({"format": args.format, "ids": ids}),
            )?;
            json!({"count": ids.len(), "text": text})
        }
        Err(error) => return Err(error),
    };
    let text = result["text"].as_str().unwrap_or_default();
    let count = result["count"].as_u64().unwrap_or(0);
    match &args.output {
        Some(path) => {
            std::fs::write(path, text).map_err(|e| {
                CliError::failure(format!("Couldn't write {}: {e}", path.display()))
            })?;
            ctx.out.json(&json!({"format": args.format, "count": count, "path": path, "collection": collection_name}));
            ctx.out.success(format!(
                "Exported {count} {} to {}",
                if count == 1 { "entry" } else { "entries" },
                path.display()
            ));
        }
        None => {
            ctx.out.json(&json!({"format": args.format, "count": count, "text": text, "collection": collection_name}));
            if ctx.out.human() {
                print!("{text}");
                if !text.ends_with('\n') {
                    println!();
                }
            }
        }
    }
    Ok(())
}

fn all_source_ids(ctx: &mut Ctx, collection_id: Option<&str>) -> Result<Vec<String>> {
    let mut ids = Vec::new();
    let mut offset = 0;
    loop {
        let page = ctx.call(
            "library.source.list",
            json!({"collectionId": collection_id, "offset": offset, "limit": 500}),
        )?;
        ids.extend(
            page["items"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|s| s["id"].as_str().map(str::to_string)),
        );
        match page["nextOffset"].as_u64() {
            Some(next) if next > offset as u64 && ids.len() < 100_000 => offset = next as usize,
            _ => return Ok(ids),
        }
    }
}

// ---------------------------------------------------------------------------------------------
// collections

pub fn collections(ctx: &mut Ctx, command: Option<CollectionsCommand>) -> Result<()> {
    match command.unwrap_or(CollectionsCommand::List) {
        CollectionsCommand::List => {
            let list = ctx.call("library.collection.list", json!({}))?;
            let tree = collection_tree(&list);
            ctx.out.json(&json!({"collections": tree.iter().map(|c| json!({"id": c.id, "name": c.name, "parentId": c.parent, "path": c.path})).collect::<Vec<_>>()}));
            if tree.is_empty() {
                ctx.out
                    .line("No collections yet. `key collections create <name>` makes one.");
            } else if ctx.out.tty {
                let rows: Vec<Vec<String>> = tree
                    .iter()
                    .map(|c| vec![c.id.clone(), format!("{}{}", "  ".repeat(c.depth), c.name)])
                    .collect();
                ctx.out.table(&["ID", "COLLECTION"], &rows);
            } else {
                let rows: Vec<Vec<String>> = tree
                    .iter()
                    .map(|c| vec![c.id.clone(), c.path.clone()])
                    .collect();
                ctx.out.table(&["ID", "COLLECTION"], &rows);
            }
            Ok(())
        }
        CollectionsCommand::Create { name, parent } => {
            let parent_id = match parent {
                Some(p) => Some(collection(ctx, &p)?.id),
                None => None,
            };
            let created = ctx.call(
                "library.collection.create",
                json!({"name": name, "parentId": parent_id}),
            )?;
            ctx.out.json(&json!({"collection": created}));
            ctx.out.success(format!(
                "Created “{}”{}",
                created["name"].as_str().unwrap_or(&name),
                created["id"]
                    .as_str()
                    .map(|id| ctx.out.paint(Style::Dim, &format!("  {id}")))
                    .unwrap_or_default()
            ));
            Ok(())
        }
        CollectionsCommand::Add {
            collection: wanted,
            ids,
        } => membership(ctx, &wanted, ids, true),
        CollectionsCommand::Remove {
            collection: wanted,
            ids,
        } => membership(ctx, &wanted, ids, false),
    }
}

fn membership(ctx: &mut Ctx, wanted: &str, ids: Vec<String>, present: bool) -> Result<()> {
    let found = collection(ctx, wanted)?;
    let changed = ctx.call(
        "library.collection.setMembership",
        json!({"collectionId": found.id, "ids": ids, "present": present}),
    )?;
    let count = changed.as_u64().unwrap_or(0);
    ctx.out.json(&json!({"collection": {"id": found.id, "path": found.path}, "changed": count, "present": present}));
    let noun = if count == 1 { "source" } else { "sources" };
    ctx.out.success(if present {
        format!("Added {count} {noun} to “{}”", found.path)
    } else {
        format!("Removed {count} {noun} from “{}”", found.path)
    });
    Ok(())
}

// ---------------------------------------------------------------------------------------------
// tags

pub fn tags_json(list: &Value) -> Value {
    let tree = &list["tree"];
    let tags: Vec<Value> = list["tags"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|t| {
            let name = t["name"].as_str().unwrap_or_default();
            json!({"name": name, "count": t["count"].as_u64().unwrap_or(0), "parent": tree[name]["parent"]})
        })
        .collect();
    json!({"tags": tags})
}

pub fn tags(ctx: &mut Ctx, command: Option<TagsCommand>) -> Result<()> {
    match command.unwrap_or(TagsCommand::List) {
        TagsCommand::List => {
            let list = ctx.call("library.tag.list", json!({}))?;
            let shaped = tags_json(&list);
            ctx.out.json(&shaped);
            let rows: Vec<Vec<String>> = shaped["tags"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|t| {
                    let name = t["name"].as_str().unwrap_or_default();
                    let parent = t["parent"]
                        .as_str()
                        .map(|p| format!("{p}/"))
                        .unwrap_or_default();
                    vec![t["count"].to_string(), format!("{parent}{name}")]
                })
                .collect();
            if rows.is_empty() {
                ctx.out.line("No tags yet.");
            } else {
                ctx.out.table(&["SOURCES", "TAG"], &rows);
            }
            Ok(())
        }
        TagsCommand::Create {
            name,
            parent,
            color,
        } => {
            let mut entry = json!({"parent": parent});
            if let Some(color) = color {
                entry["color"] = json!(color);
            }
            let mut tree = Map::new();
            tree.insert(name.clone(), entry);
            ctx.call(
                "library.tag.apply",
                json!({"operations": [{"tree": tree}], "label": format!("Create tag {name}")}),
            )?;
            ctx.out
                .json(&json!({"tag": {"name": name, "parent": parent}}));
            ctx.out.success(format!("Created tag “{name}”"));
            Ok(())
        }
        TagsCommand::Add { tag, ids } => tag_sources(ctx, tag, ids, true),
        TagsCommand::Remove { tag, ids } => tag_sources(ctx, tag, ids, false),
    }
}

fn tag_sources(ctx: &mut Ctx, tag: String, ids: Vec<String>, add: bool) -> Result<()> {
    let key = if add { "add" } else { "remove" };
    let changed = ctx.call("library.source.tag", json!({"ids": ids, key: [tag]}))?;
    let count = changed.as_u64().unwrap_or(0);
    ctx.out
        .json(&json!({"tag": tag, "changed": count, "added": add}));
    let noun = if count == 1 { "source" } else { "sources" };
    ctx.out.success(if add {
        format!("Tagged {count} {noun} “{tag}”")
    } else {
        format!("Removed “{tag}” from {count} {noun}")
    });
    Ok(())
}

// ---------------------------------------------------------------------------------------------
// notes

fn note_summary(note: &Value) -> Value {
    json!({"id": note["id"], "title": note["title"], "sourceId": note["sourceId"], "createdAt": note["createdAt"], "updatedAt": note["updatedAt"]})
}

fn date(ms: &Value) -> String {
    let Some(ms) = ms.as_i64() else {
        return String::new();
    };
    let secs = ms / 1000;
    let t = secs as libc::time_t;
    let mut tm: libc::tm = unsafe { std::mem::zeroed() };
    if unsafe { libc::localtime_r(&t, &mut tm) }.is_null() {
        return String::new();
    }
    format!(
        "{:04}-{:02}-{:02}",
        tm.tm_year + 1900,
        tm.tm_mon + 1,
        tm.tm_mday
    )
}

pub fn notes(ctx: &mut Ctx, command: Option<NotesCommand>) -> Result<()> {
    match command.unwrap_or(NotesCommand::List { source: None }) {
        NotesCommand::List { source } => {
            let list = ctx.call("note.list", json!({"sourceId": source}))?;
            let notes: Vec<Value> = list
                .as_array()
                .into_iter()
                .flatten()
                .map(note_summary)
                .collect();
            ctx.out.json(&json!({"notes": notes}));
            let rows: Vec<Vec<String>> = notes
                .iter()
                .map(|n| {
                    vec![
                        n["id"].as_str().unwrap_or_default().into(),
                        date(&n["updatedAt"]),
                        n["title"].as_str().unwrap_or_default().into(),
                    ]
                })
                .collect();
            if rows.is_empty() {
                ctx.out.line("No notes.");
            } else {
                ctx.out.table(&["ID", "UPDATED", "TITLE"], &rows);
            }
            Ok(())
        }
        NotesCommand::Show { id } => {
            let note = get_note(ctx, &id)?;
            ctx.out.json(&json!({"note": note}));
            if ctx.out.human() {
                let body = note["body"].as_str().unwrap_or_default();
                print!("{body}");
                if !body.ends_with('\n') {
                    println!();
                }
            }
            Ok(())
        }
        NotesCommand::Append { id, text } => {
            let addition = join_text(&text)?;
            let note = get_note(ctx, &id)?;
            let body = append_body(note["body"].as_str().unwrap_or_default(), &addition);
            let saved = ctx.call("note.save", json!({"id": id, "body": body, "title": note["title"], "sourceId": note["sourceId"]}))?;
            ctx.out.json(&json!({"note": note_summary(&saved)}));
            ctx.out.success(format!(
                "Appended to “{}”",
                saved["title"].as_str().unwrap_or(&id)
            ));
            Ok(())
        }
        NotesCommand::New {
            title,
            source,
            text,
        } => {
            let body = join_text(&text)?;
            let saved = ctx.call(
                "note.save",
                json!({"body": body, "title": title, "sourceId": source}),
            )?;
            ctx.out.json(&json!({"note": note_summary(&saved)}));
            ctx.out.success(format!(
                "Saved “{}”{}",
                saved["title"].as_str().unwrap_or("note"),
                saved["id"]
                    .as_str()
                    .map(|id| ctx.out.paint(Style::Dim, &format!("  {id}")))
                    .unwrap_or_default()
            ));
            Ok(())
        }
    }
}

fn get_note(ctx: &mut Ctx, id: &str) -> Result<Value> {
    let note = ctx.call("note.get", json!({"id": id}))?;
    if note.is_null() {
        return Err(
            CliError::not_found("unknown_note", format!("No note `{id}`"))
                .hint("`key notes` lists them."),
        );
    }
    Ok(note)
}

/// Appends as a new paragraph.
pub fn append_body(body: &str, addition: &str) -> String {
    let addition = addition.trim_end();
    let trimmed = body.trim_end();
    if trimmed.is_empty() {
        format!("{addition}\n")
    } else {
        format!("{trimmed}\n\n{addition}\n")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::output::Mode;

    #[test]
    fn classifies_inputs() {
        assert_eq!(
            classify("10.1038/s41586-020-2649-2").unwrap(),
            Input::Doi("10.1038/s41586-020-2649-2".into())
        );
        assert_eq!(
            classify("https://doi.org/10.1000/xyz123").unwrap(),
            Input::Doi("10.1000/xyz123".into())
        );
        assert_eq!(
            classify("doi:10.1000/ABC.").unwrap(),
            Input::Doi("10.1000/ABC".into())
        );
        assert_eq!(
            classify("arXiv:2101.00001v2").unwrap(),
            Input::Arxiv("2101.00001v2".into())
        );
        assert_eq!(
            classify("https://arxiv.org/abs/1706.03762").unwrap(),
            Input::Arxiv("1706.03762".into())
        );
        assert_eq!(
            classify("https://arxiv.org/pdf/1706.03762.pdf").unwrap(),
            Input::Arxiv("1706.03762".into())
        );
        assert_eq!(
            classify("10.48550/arXiv.1706.03762").unwrap(),
            Input::Arxiv("1706.03762".into())
        );
        assert_eq!(
            classify("hep-th/9901001").unwrap(),
            Input::Arxiv("hep-th/9901001".into())
        );
        assert_eq!(
            classify("978-0-262-03384-8").unwrap(),
            Input::Isbn("9780262033848".into())
        );
        assert_eq!(
            classify("ISBN 0-306-40615-2").unwrap(),
            Input::Isbn("0306406152".into())
        );
        assert!(classify("978-0-262-03384-9").is_err());
        assert_eq!(
            classify("https://example.org/a").unwrap(),
            Input::Url("https://example.org/a".into())
        );
        let file = tempfile::NamedTempFile::new().unwrap();
        assert!(matches!(
            classify(file.path().to_str().unwrap()).unwrap(),
            Input::File(_)
        ));
        assert_eq!(classify("not a thing").unwrap_err().class, Class::Usage);
    }

    #[test]
    fn builds_candidates_from_lookups() {
        let found = json!({"title": "Attention Is All You Need", "authors": ["Ashish Vaswani"], "year": 2017, "journal": null, "doi": null, "abstractText": "…"});
        let candidate = candidate_from_lookup(&Input::Arxiv("1706.03762".into()), &found);
        assert_eq!(
            candidate,
            json!({"kind": "reference", "itemType": "article", "title": "Attention Is All You Need", "year": 2017, "abstract": "…", "authors": ["Ashish Vaswani"], "arxivId": "1706.03762", "doi": "10.48550/arXiv.1706.03762"})
        );
    }

    #[test]
    fn builds_a_book_from_its_isbn_lookup() {
        // What library.scholarly.lookup answers for an ISBN (Open Library).
        let found = json!({"source": "openlibrary", "title": "Introduction to Algorithms: Third edition", "authors": ["Thomas H. Cormen"], "year": 2009, "landingUrl": "https://openlibrary.org/books/OL1M/x", "isbn": "9780262033848", "publisher": "MIT Press", "place": "Cambridge, Mass", "itemType": "book"});
        let input = classify("ISBN 0-262-03384-4").unwrap();
        assert_eq!(lookup_resource(&input), "ISBN 0262033844");
        assert_eq!(
            candidate_from_lookup(&input, &found),
            json!({"kind": "reference", "itemType": "book", "title": "Introduction to Algorithms: Third edition", "year": 2009, "url": "https://openlibrary.org/books/OL1M/x", "publisher": "MIT Press", "place": "Cambridge, Mass", "authors": ["Thomas H. Cormen"], "isbn": "9780262033848"})
        );
    }

    #[test]
    fn reports_the_ids_files_and_web_pages_were_added_as() {
        // library.import.files: one entry per file (key-desktop-host's import_file).
        let files = json!([{"hash": "ab12", "id": "s7", "title": "Paper"}]);
        assert_eq!(
            file_record("paper.pdf", &files),
            (json!({"input": "paper.pdf", "id": "s7", "title": "Paper", "state": "library", "existed": false}), vec!["s7".to_string()])
        );
        let again = json!([{"hash": "ab12", "id": "s7", "title": "Paper", "existing": true}]);
        assert_eq!(file_record("paper.pdf", &again).0["existed"], json!(true));
        // A media file answers without its hash.
        let media = json!([{"id": "m1", "hash": null, "title": "Talk"}]);
        assert_eq!(file_record("talk.mp4", &media).1, vec!["m1".to_string()]);
        // library.source.importUrl: the source itself, its fields at the top level.
        let page = json!({"id": "s8", "kind": "web", "title": "A page", "url": "https://example.org/a", "tags": [], "collections": []});
        assert_eq!(
            url_record("https://example.org/a", &page),
            (json!({"input": "https://example.org/a", "id": "s8", "title": "A page", "state": "library", "existed": false}), vec!["s8".to_string()])
        );
        assert_eq!(url_record("https://example.org/a", &Value::Null).1, Vec::<String>::new());
    }

    #[test]
    fn parses_years() {
        assert_eq!(parse_years("2019").unwrap(), (Some(2019), Some(2019)));
        assert_eq!(parse_years("2015-2020").unwrap(), (Some(2015), Some(2020)));
        assert_eq!(parse_years("2015-").unwrap(), (Some(2015), None));
        assert_eq!(parse_years("-2010").unwrap(), (None, Some(2010)));
        assert!(parse_years("-").is_err());
        assert!(parse_years("soon").is_err());
    }

    #[test]
    fn builds_collection_paths() {
        let list = json!([{"id": "c2", "name": "Chapter 1", "parentId": "c1"}, {"id": "c1", "name": "Thesis", "parentId": null}, {"id": "c3", "name": "Chapter 1", "parentId": null}]);
        let tree = collection_tree(&list);
        let paths: Vec<(&str, usize)> = tree.iter().map(|c| (c.path.as_str(), c.depth)).collect();
        assert_eq!(
            paths,
            vec![("Thesis", 0), ("Thesis/Chapter 1", 1), ("Chapter 1", 0)]
        );
        assert_eq!(find_collection(&tree, "thesis/chapter 1").unwrap().id, "c2");
        assert_eq!(find_collection(&tree, "Chapter 1").unwrap().id, "c3");
        assert_eq!(find_collection(&tree, "c1").unwrap().name, "Thesis");
        assert_eq!(
            find_collection(&tree, "Nope").unwrap_err().class,
            Class::NotFound
        );
    }

    #[test]
    fn shapes_authors_and_snippets() {
        let source = json!({"creators": [{"family": "Narang", "given": "S."}, {"family": "Lee", "given": "K."}, {"literal": "WHO", "role": "editor"}]});
        assert_eq!(authors_short(&source), "Narang & Lee");
        assert_eq!(author_names(&source, false), vec!["Narang, S.", "Lee, K."]);
        let out = Output::plain(Mode::Human);
        assert_eq!(snippet(&out, "the [[sleep]] study"), "the sleep study");
    }

    #[test]
    fn picks_windows_and_appends() {
        let context = json!({"windows": [{"windowId": 1, "workspaceId": "w2", "focused": true}, {"windowId": 3, "workspaceId": "w1", "focused": false}, {"windowId": 4, "workspaceId": "w1", "focused": true}]});
        assert_eq!(pick_window(&context, "w1"), Some(4));
        assert_eq!(pick_window(&context, "w9"), None);
        assert_eq!(append_body("# Notes\n", "More."), "# Notes\n\nMore.\n");
        assert_eq!(append_body("", "First."), "First.\n");
    }
}
