// The book's package: META-INF/container.xml names the OPF; the OPF lists the book's metadata,
// its files (the manifest) and its reading order (the spine); the table of contents is the
// EPUB 3 navigation document (`nav epub:type="toc"`), else the EPUB 2 NCX.
use crate::archive::{self, Archive};
use crate::xml::{self, Element};
use serde::Serialize;
use std::io::{Read, Seek};

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Metadata {
    pub title: String,
    pub creators: Vec<String>,
    pub language: Option<String>,
    pub publisher: Option<String>,
    pub date: Option<String>,
    pub identifier: Option<String>,
    pub isbn: Option<String>,
    pub description: Option<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Item {
    pub id: String,
    /// The entry name in the archive.
    pub path: String,
    pub media_type: String,
    pub properties: Vec<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct SpineItem {
    pub idref: String,
    pub linear: bool,
}

/// A table of contents entry: where it points (an entry name and a fragment).
#[derive(Clone, Debug, PartialEq)]
pub struct NavPoint {
    pub title: String,
    pub depth: usize,
    pub path: String,
    pub fragment: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Package {
    pub opf_path: String,
    pub metadata: Metadata,
    pub manifest: Vec<Item>,
    pub spine: Vec<SpineItem>,
    pub toc: Vec<NavPoint>,
}

impl Package {
    pub fn item(&self, id: &str) -> Option<&Item> {
        self.manifest.iter().find(|i| i.id == id)
    }

    pub fn item_at(&self, path: &str) -> Option<&Item> {
        self.manifest.iter().find(|i| i.path == path)
    }
}

const TOC_LIMIT: usize = 5_000;

fn clean(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub fn read<R: Read + Seek>(zip: &mut Archive<R>) -> Result<Package, String> {
    let container = xml::parse_xml(&zip.text("META-INF/container.xml")?).ok_or("The book's container.xml cannot be read")?;
    let mut rootfiles = Vec::new();
    container.find_all("rootfile", &mut rootfiles);
    let opf_path = rootfiles
        .iter()
        .filter(|r| r.attr("media-type").is_none_or(|m| m == "application/oebps-package+xml"))
        .find_map(|r| r.attr("full-path"))
        .map(|p| archive::percent_decode(p.trim_start_matches('/')))
        .filter(|p| archive::safe_name(p))
        .ok_or("The book names no package (OPF)")?;
    let opf = xml::parse_xml(&zip.text(&opf_path)?).ok_or("The book's package (OPF) cannot be read")?;
    let package = opf.find("package").ok_or("The book's package (OPF) has no package")?;

    let metadata = package.find("metadata").map(read_metadata).unwrap_or_default();
    let mut manifest = Vec::new();
    if let Some(list) = package.find("manifest") {
        for item in list.elements().filter(|e| e.name == "item") {
            let (Some(id), Some(href)) = (item.attr("id"), item.attr("href")) else { continue };
            let Some(path) = archive::resolve(&opf_path, href) else { continue };
            manifest.push(Item {
                id: id.to_string(),
                path,
                media_type: item.attr("media-type").unwrap_or("").to_ascii_lowercase(),
                properties: item.attr("properties").unwrap_or("").split_whitespace().map(str::to_string).collect(),
            });
        }
    }
    let spine_element = package.find("spine");
    let spine: Vec<SpineItem> = spine_element
        .map(|s| {
            s.elements()
                .filter(|e| e.name == "itemref")
                .filter_map(|e| Some(SpineItem { idref: e.attr("idref")?.to_string(), linear: e.attr("linear") != Some("no") }))
                .collect()
        })
        .unwrap_or_default();
    if spine.is_empty() {
        return Err("The book has no chapters in its reading order (spine)".into());
    }
    let mut package = Package { opf_path, metadata, manifest, spine, toc: Vec::new() };
    // EPUB 3's navigation document first, then the NCX the spine names (or any NCX).
    let nav = package.manifest.iter().find(|i| i.properties.iter().any(|p| p == "nav")).map(|i| i.path.clone());
    if let Some(nav) = nav {
        if let Ok(text) = zip.text(&nav) {
            package.toc = nav_toc(&xml::parse_document(&text), &nav);
        }
    }
    if package.toc.is_empty() {
        let ncx_id = spine_element.and_then(|s| s.attr("toc")).map(str::to_string);
        let ncx = ncx_id
            .and_then(|id| package.item(&id).map(|i| i.path.clone()))
            .or_else(|| package.manifest.iter().find(|i| i.media_type == "application/x-dtbncx+xml").map(|i| i.path.clone()));
        if let Some(ncx) = ncx {
            if let Some(doc) = zip.text(&ncx).ok().and_then(|t| xml::parse_xml(&t)) {
                package.toc = ncx_toc(&doc, &ncx);
            }
        }
    }
    Ok(package)
}

fn read_metadata(meta: &Element) -> Metadata {
    fn values<'a>(meta: &'a Element, name: &'a str) -> impl Iterator<Item = String> + 'a {
        meta.elements().filter(move |e| e.name == name).map(|e| clean(&e.text())).filter(|t| !t.is_empty())
    }
    let all = |name: &'static str| values(meta, name);
    let identifiers: Vec<String> = all("identifier").collect();
    let isbn = identifiers.iter().find_map(|id| {
        let digits: String = id.trim_start_matches("urn:isbn:").trim_start_matches("isbn:").chars().filter(|c| c.is_ascii_digit() || *c == 'X').collect();
        ((digits.len() == 13 && (digits.starts_with("978") || digits.starts_with("979"))) || (digits.len() == 10 && id.to_ascii_lowercase().contains("isbn"))).then_some(digits)
    });
    Metadata {
        title: all("title").next().unwrap_or_default(),
        creators: all("creator").collect(),
        language: all("language").next(),
        publisher: all("publisher").next(),
        date: all("date").next(),
        identifier: identifiers.first().cloned(),
        isbn,
        description: all("description").next().map(|d| xml::parse_html(&d).text().trim().to_string()).filter(|d| !d.is_empty()),
    }
}

fn target(base: &str, href: &str) -> Option<(String, Option<String>)> {
    let path = archive::resolve(base, href)?;
    let fragment = href.split_once('#').map(|(_, f)| archive::percent_decode(f)).filter(|f| !f.is_empty());
    Some((path, fragment))
}

/// EPUB 3: the `nav` whose `epub:type` is `toc` (else the first), its nested lists.
fn nav_toc(doc: &Element, base: &str) -> Vec<NavPoint> {
    let mut navs = Vec::new();
    doc.find_all("nav", &mut navs);
    let Some(nav) = navs.iter().find(|n| n.attr_local("type").is_some_and(|t| t.split_whitespace().any(|t| t == "toc"))).or(navs.first()) else { return Vec::new() };
    let mut out = Vec::new();
    if let Some(list) = nav.elements().find(|e| e.name == "ol" || e.name == "ul") {
        nav_list(list, base, 0, &mut out);
    }
    out
}

fn nav_list(list: &Element, base: &str, depth: usize, out: &mut Vec<NavPoint>) {
    for li in list.elements().filter(|e| e.name == "li") {
        if out.len() >= TOC_LIMIT || depth > 16 {
            return;
        }
        let link = li.elements().find(|e| e.name == "a" || e.name == "span");
        if let Some(link) = link {
            let title = clean(&link.text());
            if let Some((path, fragment)) = link.attr("href").and_then(|h| target(base, h)) {
                if !title.is_empty() {
                    out.push(NavPoint { title, depth, path, fragment });
                }
            }
        }
        if let Some(sub) = li.elements().find(|e| e.name == "ol" || e.name == "ul") {
            nav_list(sub, base, depth + 1, out);
        }
    }
}

/// EPUB 2: the NCX's `navMap` of nested `navPoint`s.
fn ncx_toc(doc: &Element, base: &str) -> Vec<NavPoint> {
    let mut out = Vec::new();
    if let Some(map) = doc.find("navmap") {
        ncx_points(map, base, 0, &mut out);
    }
    out
}

fn ncx_points(parent: &Element, base: &str, depth: usize, out: &mut Vec<NavPoint>) {
    for point in parent.elements().filter(|e| e.name == "navpoint") {
        if out.len() >= TOC_LIMIT || depth > 16 {
            return;
        }
        let title = point.elements().find(|e| e.name == "navlabel").map(|l| clean(&l.text())).unwrap_or_default();
        let href = point.elements().find(|e| e.name == "content").and_then(|c| c.attr("src"));
        if let Some((path, fragment)) = href.and_then(|h| target(base, h)) {
            if !title.is_empty() {
                out.push(NavPoint { title, depth, path, fragment });
            }
        }
        ncx_points(point, base, depth + 1, out);
    }
}
