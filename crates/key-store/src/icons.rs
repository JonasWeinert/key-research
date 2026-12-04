//! Site icons for sources, publishers and journals.
//!
//! A saved page offers icon candidates (its `<link rel=icon>` family, the web manifest's
//! icons, what the browser shows, and `/favicon.ico`). This module ranks them (SVG, then
//! PNG at 64 px or more, then ICO), fetches the best through the host's safe fetcher,
//! and stores the normalised PNG once in the shared content-addressed store (key-favicons).
//! The workspace database records which icon a source, a site, a publisher and a journal
//! use, so later sources from the same host or journal reuse it without a fetch.
use crate::{
    Result, Source, Store, e,
    html_dom::{Dom, ROOT},
    now_ms,
};
use key_favicons::{Icon, IconStore};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use url::Url;

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS icons (
  hash TEXT PRIMARY KEY,
  tone TEXT NOT NULL DEFAULT 'plain',
  added_at INTEGER NOT NULL
);
-- The icon a source shows, and the site it came from.
CREATE TABLE IF NOT EXISTS source_icons (
  source_id TEXT PRIMARY KEY REFERENCES sources(id) ON DELETE CASCADE,
  icon TEXT NOT NULL,
  site TEXT,
  at INTEGER NOT NULL
);
-- Icons by owner: kind 'site' (host without www.), 'publisher' (lower-cased name) or
-- 'container' ('issn:<ISSN>' or 'title:<lower-cased title>').
CREATE TABLE IF NOT EXISTS icon_owners (
  kind TEXT NOT NULL,
  key TEXT NOT NULL,
  icon TEXT NOT NULL,
  site TEXT,
  at INTEGER NOT NULL,
  PRIMARY KEY (kind, key)
);
";

pub(crate) fn ensure_schema(db: &Connection) -> Result<()> {
    db.execute_batch(SCHEMA).map_err(e)
}

/// The columns `select_sources` adds: the source's own icon, its journal's and its publisher's.
/// Keys are normalised the way `container_keys` and `publisher_key` do it (ASCII case only,
/// spaces trimmed), so SQL and Rust agree.
pub(crate) const COLUMNS: [&str; 3] = [
    "(SELECT json_object('hash', i.hash, 'tone', i.tone) FROM source_icons x JOIN icons i ON i.hash = x.icon WHERE x.source_id = s.id)",
    "(SELECT json_object('hash', i.hash, 'tone', i.tone) FROM icon_owners o JOIN icons i ON i.hash = o.icon WHERE o.kind = 'container' AND o.key IN ('issn:' || upper(trim(s.issn)), 'title:' || lower(trim(s.container_title))) ORDER BY o.key LIMIT 1)",
    "(SELECT json_object('hash', i.hash, 'tone', i.tone) FROM icon_owners o JOIN icons i ON i.hash = o.icon WHERE o.kind = 'publisher' AND o.key = lower(trim(s.publisher)))",
];
pub(crate) fn decorate(fields: &mut serde_json::Map<String, serde_json::Value>, values: [Option<String>; 3]) {
    for (name, value) in ["siteIcon", "containerIcon", "publisherIcon"].into_iter().zip(values) {
        if let Some(value) = value.and_then(|v| serde_json::from_str::<serde_json::Value>(&v).ok()) {
            fields.insert(name.into(), value);
        }
    }
}

/// What `Store::sweep_icons` did.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IconSweep {
    /// Uses of icons whose files were gone (sources, sites, journals, publishers).
    pub forgotten: usize,
    /// Icon rows nothing used.
    pub unused_rows: usize,
    /// Files removed from the shared store.
    pub removed_files: usize,
    pub freed_bytes: u64,
}

/// One stored icon as the UI needs it: the store file name and how it reads.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct IconRef {
    pub hash: String,
    pub tone: String,
}
impl IconRef {
    fn of(icon: &Icon) -> Self {
        Self { hash: icon.hash.clone(), tone: icon.tone.as_str().into() }
    }
}

/// One icon candidate. `rel` is `icon`, `apple-touch-icon`, `mask-icon`, `manifest`,
/// `manifest-icon`, `browser` (the tab's icon as the browser shows it) or `fallback`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IconLink {
    pub url: String,
    pub rel: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sizes: Option<String>,
    #[serde(default, rename = "type", skip_serializing_if = "Option::is_none")]
    pub mime: Option<String>,
}

/// Junk real pages put around attributes: BMJ writes `rel="”apple-touch-icon”"`.
fn unquote(value: &str) -> &str {
    let value = value.trim().trim_start_matches(['"', '\'', '“', '”', '‘', '’']);
    value.find(['"', '“', '”', '’']).map_or(value, |end| &value[..end]).trim()
}

fn absolute(base: &Url, href: &str) -> Option<String> {
    let href = unquote(href);
    if href.len() > 4096 || href.is_empty() {
        return None;
    }
    if href.get(..11).is_some_and(|p| p.eq_ignore_ascii_case("data:image/")) {
        return Some(href.to_string());
    }
    let url = base.join(href).ok()?;
    (matches!(url.scheme(), "http" | "https") && url.host_str().is_some() && url.username().is_empty() && url.password().is_none()).then(|| url.to_string())
}

/// The page's own icon declarations, in document order.
pub fn links(html: &str, page_url: &str) -> Vec<IconLink> {
    let Ok(page) = Url::parse(page_url) else { return Vec::new() };
    let dom = Dom::parse(html);
    let nodes = dom.descendants(ROOT);
    let base = nodes
        .iter()
        .find(|&&id| dom.tag(id) == "base")
        .and_then(|&id| dom.attr(id, "href"))
        .and_then(|href| page.join(href).ok())
        .unwrap_or(page);
    let mut out = Vec::new();
    for id in nodes.into_iter().filter(|&id| dom.tag(id) == "link") {
        let rel = unquote(dom.attr(id, "rel").unwrap_or("")).to_ascii_lowercase();
        let tokens: Vec<&str> = rel.split_whitespace().collect();
        let rel = if tokens.contains(&"manifest") {
            "manifest"
        } else if tokens.iter().any(|t| t.starts_with("apple-touch-icon")) {
            "apple-touch-icon"
        } else if tokens.contains(&"mask-icon") {
            "mask-icon"
        } else if tokens.contains(&"icon") {
            "icon"
        } else {
            continue;
        };
        let Some(url) = dom.attr(id, "href").and_then(|h| absolute(&base, h)) else { continue };
        out.push(IconLink {
            url,
            rel: rel.into(),
            sizes: dom.attr(id, "sizes").map(|s| s.trim().to_ascii_lowercase()).filter(|s| !s.is_empty() && s.len() <= 200),
            mime: dom.attr(id, "type").map(|s| unquote(s).to_ascii_lowercase()).filter(|s| !s.is_empty() && s.len() <= 100),
        });
        if out.len() >= 64 {
            break;
        }
    }
    out
}

/// The icons a web manifest lists. Monochrome-only icons are skipped: they are masks.
pub fn manifest_links(json: &str, manifest_url: &str) -> Vec<IconLink> {
    let (Ok(base), Ok(manifest)) = (Url::parse(manifest_url), serde_json::from_str::<serde_json::Value>(json)) else { return Vec::new() };
    let Some(icons) = manifest["icons"].as_array() else { return Vec::new() };
    icons
        .iter()
        .take(64)
        .filter(|i| i["purpose"].as_str().is_none_or(|p| p.split_whitespace().any(|p| p != "monochrome")))
        .filter_map(|i| {
            Some(IconLink {
                url: absolute(&base, i["src"].as_str()?)?,
                rel: "manifest-icon".into(),
                sizes: i["sizes"].as_str().map(|s| s.to_ascii_lowercase()),
                mime: i["type"].as_str().map(|s| s.to_ascii_lowercase()),
            })
        })
        .collect()
}

#[derive(PartialEq)]
enum Format {
    Svg,
    Ico,
    Raster,
}
fn format(link: &IconLink) -> Format {
    let mime = link.mime.as_deref().unwrap_or("");
    let path = if link.url.starts_with("data:") {
        String::new()
    } else {
        Url::parse(&link.url).map(|u| u.path().to_ascii_lowercase()).unwrap_or_default()
    };
    if mime.contains("svg") || path.ends_with(".svg") || link.url.get(..14).is_some_and(|p| p.eq_ignore_ascii_case("data:image/svg")) {
        Format::Svg
    } else if mime.contains("icon") || mime.contains("ico") || path.ends_with(".ico") {
        Format::Ico
    } else {
        Format::Raster
    }
}
/// The largest declared size, 0 when unknown.
fn size(link: &IconLink) -> u32 {
    let declared = link.sizes.as_deref().unwrap_or("").split_whitespace().filter_map(|s| s.split_once('x')).filter_map(|(w, h)| Some(w.parse::<u32>().ok()?.max(h.parse().ok()?))).max().unwrap_or(0);
    if declared == 0 && link.rel == "apple-touch-icon" { 180 } else { declared }
}
/// (tier, cost): lower is better. SVG, then PNG at 64 px or more (128 or the smallest above
/// it, else the largest), then the manifest's, then ICO, then the browser's and small PNGs,
/// then a mask silhouette, then `/favicon.ico`.
fn rank_of(link: &IconLink) -> (u8, u32) {
    let size = size(link);
    let near = |s: u32| if s >= 128 { s - 128 } else { 1000 + (128 - s) };
    match link.rel.as_str() {
        "fallback" => (7, 0),
        "mask-icon" => (6, 0),
        "manifest" => (2, 0),
        "browser" => (5, 0),
        _ => match format(link) {
            Format::Svg => (0, 0),
            Format::Ico => (3, 0),
            Format::Raster if size >= 64 => (1, near(size) * 2 + u32::from(link.rel != "icon")),
            Format::Raster => (if link.rel == "manifest-icon" { 2 } else { 5 }, 10_000 - size.min(9_999)),
        },
    }
}

/// Every candidate once, best first, with the site's `/favicon.ico` last.
pub fn rank(links: &[IconLink], page_url: &str) -> Vec<IconLink> {
    let mut seen = std::collections::HashSet::new();
    let mut ranked: Vec<(usize, &IconLink)> = Vec::new();
    // Best first, so a URL listed twice keeps its better reading.
    let mut order: Vec<(usize, &IconLink)> = links.iter().enumerate().collect();
    order.sort_by_key(|(i, l)| (rank_of(l), *i));
    for (i, link) in order {
        if seen.insert(link.url.clone()) {
            ranked.push((i, link));
        }
    }
    let mut out: Vec<IconLink> = ranked.into_iter().map(|(_, l)| l.clone()).collect();
    if let Ok(mut page) = Url::parse(page_url) {
        if matches!(page.scheme(), "http" | "https") {
            page.set_path("/favicon.ico");
            page.set_query(None);
            page.set_fragment(None);
            let fallback = page.to_string();
            if !seen.contains(&fallback) {
                out.push(IconLink { url: fallback, rel: "fallback".into(), sizes: None, mime: None });
            }
        }
    }
    out
}

/// A site's key: its host, lower-cased, without `www.`. DOI resolvers are never a site.
pub fn site_key(url: &str) -> Option<String> {
    let url = Url::parse(url).ok()?;
    if !matches!(url.scheme(), "http" | "https") {
        return None;
    }
    let host = url.host_str()?.to_ascii_lowercase();
    let host = host.strip_prefix("www.").unwrap_or(&host).to_string();
    (!is_doi_resolver(&host)).then_some(host)
}
pub fn is_doi_resolver(host: &str) -> bool {
    matches!(host, "doi.org" | "dx.doi.org" | "www.doi.org" | "hdl.handle.net")
}
fn under(host: &str, domain: &str) -> bool {
    host == domain || host.ends_with(&format!(".{domain}"))
}
/// Sites that host other publishers' work: their icon is never a journal's or publisher's.
pub fn is_aggregator(site: &str) -> bool {
    const HOSTS: &[&str] = &[
        "ncbi.nlm.nih.gov", "europepmc.org", "semanticscholar.org", "researchgate.net", "academia.edu", "jstor.org", "openalex.org", "core.ac.uk",
        "archive.org", "scholar.archive.org", "base-search.net", "dimensions.ai", "scite.ai", "connectedpapers.com", "philpapers.org", "unpaywall.org",
        "wikipedia.org", "wikidata.org", "crossref.org", "datacite.org", "x.com", "twitter.com", "reddit.com", "medium.com", "substack.com",
        "doaj.org", "sci-hub.se", "paperity.org", "scienceopen.com", "ouci.dntb.gov.ua",
    ];
    HOSTS.iter().any(|d| under(site, d)) || site.split('.').any(|p| p == "google") || is_doi_resolver(site)
}
const ACADEMIC: &[&str] = &["journalArticle", "conferencePaper", "book", "bookSection", "report", "thesis", "preprint", "manuscript", "dataset", "encyclopediaArticle"];

/// The container keys a source's journal (or proceedings, or book series) is known by.
pub fn container_keys(source: &Source) -> Vec<String> {
    let mut keys = Vec::new();
    if let Some(issn) = source.field("issn").map(|s| s.trim_matches(' ')).filter(|s| !s.is_empty()) {
        keys.push(format!("issn:{}", issn.to_ascii_uppercase()));
    }
    if let Some(title) = source.field("containerTitle").map(|s| s.trim_matches(' ')).filter(|s| !s.is_empty()) {
        keys.push(format!("title:{}", title.to_ascii_lowercase()));
    }
    keys
}
pub fn publisher_key(source: &Source) -> Option<String> {
    source.field("publisher").map(|s| s.trim_matches(' ').to_ascii_lowercase()).filter(|s| !s.is_empty())
}
/// An academic source read on its publisher's own site: that site's icon is also its
/// journal's and publisher's.
pub fn publisher_page(source: &Source, site: &str) -> bool {
    !is_aggregator(site) && (source.field("itemType").is_some_and(|t| ACADEMIC.contains(&t)) || source.field("doi").is_some())
}

/// What a fetch returned: the final URL after redirects, its media type and body.
pub struct Fetched {
    pub url: String,
    pub mime: String,
    pub bytes: Vec<u8>,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Want {
    Icon,
    Manifest,
    /// A landing page (a DOI's publisher page), for its final host and icon links.
    Page,
}
pub type Fetch<'a> = &'a dyn Fn(&str, Want) -> Result<Fetched>;

/// Most candidates fetched for one site before giving up.
const ATTEMPTS: usize = 6;

/// Fetches ranked candidates until one normalises; stores it once. Data URLs need no fetch.
pub fn fetch_best(ranked: &[IconLink], fetch: Fetch, icons: &IconStore) -> Result<Option<Icon>> {
    let mut attempts = 0;
    let mut queue: std::collections::VecDeque<IconLink> = ranked.iter().cloned().collect();
    while let Some(link) = queue.pop_front() {
        if attempts >= ATTEMPTS {
            break;
        }
        if let Some((mime, bytes)) = key_favicons::decode_data_url(&link.url) {
            if let Ok(icon) = key_favicons::normalise(&bytes, Some(&mime)) {
                icons.put(&icon)?;
                return Ok(Some(icon));
            }
            continue;
        }
        if link.url.starts_with("data:") {
            continue;
        }
        attempts += 1;
        if link.rel == "manifest" {
            if let Ok(manifest) = fetch(&link.url, Want::Manifest) {
                let text = String::from_utf8_lossy(&manifest.bytes[..manifest.bytes.len().min(64 * 1024)]).into_owned();
                // The manifest's best two go next, ahead of the page's lesser candidates.
                for link in rank(&manifest_links(&text, &manifest.url), "").into_iter().take(2).rev() {
                    queue.push_front(link);
                }
            }
            continue;
        }
        let Ok(response) = fetch(&link.url, Want::Icon) else { continue };
        if let Ok(icon) = key_favicons::normalise(&response.bytes, Some(&response.mime)) {
            icons.put(&icon)?;
            return Ok(Some(icon));
        }
    }
    Ok(None)
}

impl Store {
    fn icon_ref(&self, sql: &str, args: impl rusqlite::Params) -> Result<Option<IconRef>> {
        self.read()?
            .query_row(sql, args, |r| Ok(IconRef { hash: r.get(0)?, tone: r.get(1)? }))
            .optional()
            .map_err(e)
    }
    fn remember_icon(&self, icon: &IconRef) -> Result<()> {
        self.db()?
            .execute("INSERT INTO icons(hash, tone, added_at) VALUES (?1, ?2, ?3) ON CONFLICT(hash) DO UPDATE SET tone = excluded.tone", params![icon.hash, icon.tone, now_ms()])
            .map_err(e)?;
        Ok(())
    }
    /// The icon an owner (`site`, `publisher` or `container`) uses, if any.
    pub fn owner_icon(&self, kind: &str, key: &str) -> Result<Option<IconRef>> {
        self.icon_ref("SELECT i.hash, i.tone FROM icon_owners o JOIN icons i ON i.hash = o.icon WHERE o.kind = ?1 AND o.key = ?2", params![kind, key])
    }
    /// Sets an owner's icon. A site's is replaced by a fresher fetch; a journal or publisher
    /// keeps the first one it got, so a later page on another site cannot take it over.
    pub fn set_owner_icon(&self, kind: &str, key: &str, icon: &IconRef, site: Option<&str>) -> Result<()> {
        self.remember_icon(icon)?;
        let sql = if kind == "site" {
            "INSERT INTO icon_owners(kind, key, icon, site, at) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(kind, key) DO UPDATE SET icon = excluded.icon, site = excluded.site, at = excluded.at"
        } else {
            "INSERT OR IGNORE INTO icon_owners(kind, key, icon, site, at) VALUES (?1, ?2, ?3, ?4, ?5)"
        };
        self.db()?.execute(sql, params![kind, key, icon.hash, site, now_ms()]).map_err(e)?;
        Ok(())
    }
    pub fn source_icon(&self, id: &str) -> Result<Option<IconRef>> {
        self.icon_ref("SELECT i.hash, i.tone FROM source_icons x JOIN icons i ON i.hash = x.icon WHERE x.source_id = ?1", [id])
    }
    /// Gives a source its icon. When the source is academic and `site` is its publisher's
    /// own, the icon also becomes its journal's and publisher's.
    pub fn attach_icon(&self, source_id: &str, icon: &IconRef, site: Option<&str>) -> Result<()> {
        self.remember_icon(icon)?;
        self.db()?
            .execute(
                "INSERT INTO source_icons(source_id, icon, site, at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(source_id) DO UPDATE SET icon = excluded.icon, site = excluded.site, at = excluded.at",
                params![source_id, icon.hash, site, now_ms()],
            )
            .map_err(e)?;
        if let (Some(site), Some(source)) = (site, self.source(source_id)?) {
            if publisher_page(&source, site) {
                for key in container_keys(&source) {
                    self.set_owner_icon("container", &key, icon, Some(site))?;
                }
                if let Some(key) = publisher_key(&source) {
                    self.set_owner_icon("publisher", &key, icon, Some(site))?;
                }
            }
        }
        Ok(())
    }

    /// The icon for a page: the site's known icon when its file is still in the store (no
    /// fetch), else the best of the page's candidates, fetched, normalised and stored.
    pub fn site_icon_for_page(&self, icons: &IconStore, page_url: &str, html: &str, extra: &[IconLink], fetch: Fetch) -> Result<Option<IconRef>> {
        let Some(site) = site_key(page_url) else { return Ok(None) };
        if let Some(known) = self.owner_icon("site", &site)? {
            if icons.contains(&known.hash) {
                return Ok(Some(known));
            }
        }
        let mut candidates = links(html, page_url);
        candidates.extend(extra.iter().filter(|l| l.url.starts_with("data:image/") || site_key(&l.url).is_some()).take(32).cloned());
        let Some(icon) = fetch_best(&rank(&candidates, page_url), fetch, icons)? else { return Ok(None) };
        let icon = IconRef::of(&icon);
        self.set_owner_icon("site", &site, &icon, Some(&site))?;
        Ok(Some(icon))
    }

    /// The icons this workspace shows: a source's, a site's, a journal's or a publisher's.
    pub fn icons_in_use(&self) -> Result<std::collections::HashSet<String>> {
        let db = self.read()?;
        let mut statement = db.prepare("SELECT icon FROM source_icons UNION SELECT icon FROM icon_owners").map_err(e)?;
        let hashes = statement.query_map([], |r| r.get::<_, String>(0)).map_err(e)?.collect::<std::result::Result<_, _>>().map_err(e)?;
        Ok(hashes)
    }

    /// Tidies this workspace's icon records and sweeps the shared store (`IconStore::sweep`):
    /// icon rows nothing uses go, and so do uses of icons whose files are gone (swept by another
    /// workspace, or deleted), so the type icon shows and the next save or refresh fetches the
    /// icon again. Then this workspace's icons are marked as in use and icons no workspace has
    /// marked for `unused_for` are removed.
    pub fn sweep_icons(&self, icons: &IconStore, unused_for: std::time::Duration) -> Result<IconSweep> {
        let mut report = IconSweep::default();
        let missing: Vec<String> = self.icons_in_use()?.into_iter().filter(|hash| !icons.contains(hash)).collect();
        {
            let db = self.db()?;
            for hash in &missing {
                report.forgotten += db.execute("DELETE FROM source_icons WHERE icon = ?1", [hash]).map_err(e)?;
                report.forgotten += db.execute("DELETE FROM icon_owners WHERE icon = ?1", [hash]).map_err(e)?;
            }
            report.unused_rows = db
                .execute("DELETE FROM icons WHERE hash NOT IN (SELECT icon FROM source_icons UNION SELECT icon FROM icon_owners)", [])
                .map_err(e)?;
        }
        let swept = icons.sweep(&self.icons_in_use()?, unused_for);
        report.removed_files = swept.removed_files;
        report.freed_bytes = swept.freed_bytes;
        Ok(report)
    }

    /// For a saved page: finds (or reuses) the site's icon and attaches it to the source.
    pub fn capture_source_icon(&self, icons: &IconStore, source_id: &str, page_url: &str, html: &str, extra: &[IconLink], fetch: Fetch) -> Result<Option<IconRef>> {
        let Some(icon) = self.site_icon_for_page(icons, page_url, html, extra, fetch)? else { return Ok(None) };
        self.attach_icon(source_id, &icon, site_key(page_url).as_deref())?;
        Ok(Some(icon))
    }

    /// On a metadata refresh: a source without an icon gets the one its site, journal or
    /// publisher already has, without a fetch. With `fetch`, a source that has only a DOI
    /// follows the DOI to its publisher's landing page and takes that site's icon.
    pub fn backfill_icon(&self, icons: &IconStore, id: &str, fetch: Option<Fetch>) -> Result<Option<IconRef>> {
        let Some(source) = self.source(id)? else { return Ok(None) };
        if let Some(icon) = self.source_icon(id)? {
            if icons.contains(&icon.hash) {
                return Ok(Some(icon));
            }
        }
        let site = source.field("url").and_then(site_key);
        let mut known = None;
        if let Some(site) = &site {
            known = self.owner_icon("site", site)?.map(|i| (i, Some(site.clone())));
        }
        for key in container_keys(&source) {
            if known.is_none() {
                known = self.owner_icon("container", &key)?.map(|i| (i, None));
            }
        }
        if known.is_none() {
            if let Some(key) = publisher_key(&source) {
                known = self.owner_icon("publisher", &key)?.map(|i| (i, None));
            }
        }
        if let Some((icon, site)) = known.filter(|(i, _)| icons.contains(&i.hash)) {
            self.attach_icon(id, &icon, site.as_deref())?;
            return Ok(Some(icon));
        }
        let (Some(fetch), Some(doi)) = (fetch, source.field("doi")) else { return Ok(None) };
        let doi = doi.trim().trim_start_matches("https://doi.org/").trim_start_matches("http://dx.doi.org/");
        let Ok(landing) = fetch(&format!("https://doi.org/{doi}"), Want::Page) else { return Ok(None) };
        // The publisher's host is where the DOI landed, never doi.org.
        let Some(site) = site_key(&landing.url) else { return Ok(None) };
        let html = String::from_utf8_lossy(&landing.bytes[..landing.bytes.len().min(crate::web_meta::MAX_HTML_BYTES)]).into_owned();
        let Some(icon) = self.site_icon_for_page(icons, &landing.url, &html, &[], fetch)? else { return Ok(None) };
        self.attach_icon(id, &icon, Some(&site))?;
        Ok(Some(icon))
    }
}

#[cfg(test)]
mod tests;
