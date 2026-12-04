use super::*;
use crate::SourceInput;
use serde_json::{Value, json};
use std::{cell::RefCell, collections::HashMap, path::Path};

fn link(url: &str, rel: &str, sizes: Option<&str>, mime: Option<&str>) -> IconLink {
    IconLink { url: url.into(), rel: rel.into(), sizes: sizes.map(String::from), mime: mime.map(String::from) }
}
fn svg(colour: &str) -> Vec<u8> {
    format!(r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="{colour}"/></svg>"#).into_bytes()
}
/// A fetcher over fixed responses: URL → (final URL, media type, body). Records every call.
struct Web {
    pages: HashMap<String, (String, String, Vec<u8>)>,
    calls: RefCell<Vec<String>>,
}
impl Web {
    fn new(pages: &[(&str, &str, &str, Vec<u8>)]) -> Self {
        Self { pages: pages.iter().map(|(u, f, m, b)| (u.to_string(), (f.to_string(), m.to_string(), b.clone()))).collect(), calls: RefCell::default() }
    }
    fn fetch(&self, url: &str, _: Want) -> Result<Fetched> {
        self.calls.borrow_mut().push(url.into());
        let (final_url, mime, bytes) = self.pages.get(url).ok_or("HTTP 404")?;
        Ok(Fetched { url: final_url.clone(), mime: mime.clone(), bytes: bytes.clone() })
    }
}
fn source(store: &Store, fields: Value) -> Source {
    let fields = fields.as_object().unwrap().clone();
    store.insert_source(SourceInput { kind: "web".into(), fields, ..Default::default() }).unwrap()
}

#[test]
fn ranking_prefers_svg_then_large_png_then_manifest_then_ico() {
    let page = "https://journal.test/article/1";
    let all = [
        link("https://journal.test/favicon.ico", "icon", None, Some("image/x-icon")),
        link("https://journal.test/16.png", "icon", Some("16x16"), Some("image/png")),
        link("https://journal.test/manifest.json", "manifest", None, None),
        link("https://journal.test/touch.png", "apple-touch-icon", None, None),
        link("https://journal.test/192.png", "icon", Some("192x192"), Some("image/png")),
        link("https://journal.test/128.png", "icon", Some("128x128"), Some("image/png")),
        link("https://journal.test/mask.svg", "mask-icon", None, None),
        link("https://journal.test/icon.svg", "icon", Some("any"), Some("image/svg+xml")),
    ];
    let order: Vec<_> = rank(&all, page).into_iter().map(|l| l.url.rsplit('/').next().unwrap().to_string()).collect();
    assert_eq!(order, ["icon.svg", "128.png", "touch.png", "192.png", "manifest.json", "favicon.ico", "16.png", "mask.svg"]);
    // Without anything declared, the site's /favicon.ico is the one candidate.
    assert_eq!(rank(&[], page), [link("https://journal.test/favicon.ico", "fallback", None, None)]);
    // Equal sizes prefer the page's icon over a touch icon (no opaque padding).
    let tie = rank(&[link("https://a.test/t.png", "apple-touch-icon", Some("180x180"), None), link("https://a.test/i.png", "icon", Some("180x180"), None)], page);
    assert_eq!(tie[0].url, "https://a.test/i.png");
}

#[test]
fn links_read_real_world_markup_and_skip_unsafe_urls() {
    let html = r#"<base href="https://cdn.test/assets/"><link rel="”apple-touch-icon-precomposed”" href="”/img/icon.png”/"><link rel="SHORTCUT ICON" href="fav.ico"><link rel="alternate icon" type="image/png" href="//other.test/a.png"><link rel="icon" href="javascript:alert(1)"><link rel="icon" href="https://user:pw@x.test/i.png"><link rel="fluid-icon" href="/fluid.png"><link rel="stylesheet" href="/s.css"><link rel="icon" href="data:image/png;base64,iVBORw0KGgo=">"#;
    let found = links(html, "https://site.test/page");
    let urls: Vec<_> = found.iter().map(|l| (l.rel.as_str(), l.url.as_str())).collect();
    assert_eq!(urls, [("apple-touch-icon", "https://cdn.test/img/icon.png"), ("icon", "https://cdn.test/assets/fav.ico"), ("icon", "https://other.test/a.png"), ("icon", "data:image/png;base64,iVBORw0KGgo=")]);
    let manifest = manifest_links(r#"{"icons":[{"src":"m-512.png","sizes":"512x512"},{"src":"mono.svg","purpose":"monochrome"},{"src":"any.png","purpose":"any maskable"}]}"#, "https://site.test/app/manifest.json");
    assert_eq!(manifest.iter().map(|l| l.url.as_str()).collect::<Vec<_>>(), ["https://site.test/app/m-512.png", "https://site.test/app/any.png"]);
}

fn corpus() -> Value {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../apps/key-office/extensions/key-browser/test/corpus/icons.json");
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}
#[test]
fn corpus_pages_choose_the_expected_icon() {
    let corpus = corpus();
    let pages = corpus["pages"].as_array().unwrap();
    assert!(pages.len() >= 55);
    let mut wrong = Vec::new();
    for page in pages {
        let html: String = page["links"].as_array().unwrap().iter().map(|t| t.as_str().unwrap()).collect::<Vec<_>>().join("\n");
        let url = page["url"].as_str().unwrap();
        let chosen = rank(&links(&format!("<head>{html}</head>"), url), url);
        if chosen[0].url != page["expected"].as_str().unwrap() {
            wrong.push(format!("{}: {} (expected {})", page["name"], chosen[0].url, page["expected"]));
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}
/// The full saved pages (ignored `target/page-corpus`, absent in a fresh checkout) agree.
#[test]
fn full_corpus_pages_agree_with_the_trimmed_declarations() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../target/page-corpus");
    if !dir.is_dir() {
        eprintln!("target/page-corpus is absent; full-page check skipped");
        return;
    }
    let mut wrong = Vec::new();
    for page in corpus()["pages"].as_array().unwrap() {
        let Ok(html) = std::fs::read_to_string(dir.join(format!("{}.html", page["name"].as_str().unwrap()))) else { continue };
        let url = page["url"].as_str().unwrap();
        let chosen = rank(&links(&html, url), url);
        if chosen[0].url != page["expected"].as_str().unwrap() {
            wrong.push(format!("{}: {}", page["name"], chosen[0].url));
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

#[test]
fn a_site_icon_is_fetched_once_and_reused_by_later_sources_and_its_journal() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path().join("w")).unwrap();
    let icons = IconStore::new(dir.path().join("icons"));
    let web = Web::new(&[("https://www.nature.test/icon.svg", "https://www.nature.test/icon.svg", "image/svg+xml", svg("#c00"))]);
    let html = r#"<link rel="icon" href="/16.png" sizes="16x16"><link rel="icon" type="image/svg+xml" href="/icon.svg">"#;
    let a = source(&store, json!({"title":"A","itemType":"journalArticle","containerTitle":"Nature","issn":"0028-0836","publisher":"Springer Nature","doi":"10.1/a"}));
    let first = store.capture_source_icon(&icons, &a.id, "https://www.nature.test/articles/a", html, &[], &|u, w| web.fetch(u, w)).unwrap().unwrap();
    assert_eq!(*web.calls.borrow(), ["https://www.nature.test/icon.svg"]);
    assert!(icons.contains(&first.hash));
    // A second page on the site: no fetch at all.
    let b = source(&store, json!({"title":"B","itemType":"journalArticle","containerTitle":"Nature"}));
    let second = store.capture_source_icon(&icons, &b.id, "https://nature.test/articles/b", html, &[], &|_, _| panic!("the site's icon is known")).unwrap().unwrap();
    assert_eq!(second, first);
    // The journal and publisher got it too; a PDF of the same journal backfills without fetching.
    assert_eq!(store.owner_icon("container", "issn:0028-0836").unwrap(), Some(first.clone()));
    assert_eq!(store.owner_icon("container", "title:nature").unwrap(), Some(first.clone()));
    assert_eq!(store.owner_icon("publisher", "springer nature").unwrap(), Some(first.clone()));
    let pdf = store.insert_source(SourceInput { kind: "pdf".into(), fields: json!({"title":"C","containerTitle":" Nature "}).as_object().unwrap().clone(), ..Default::default() }).unwrap();
    assert_eq!(store.backfill_icon(&icons, &pdf.id, None).unwrap(), Some(first.clone()));
    // Library rows carry all three icons for the UI.
    let row = store.source(&pdf.id).unwrap().unwrap();
    assert_eq!(row.fields["siteIcon"], json!({"hash": first.hash, "tone": first.tone}));
    assert_eq!(row.fields["containerIcon"]["hash"], first.hash);
    let row = store.source(&a.id).unwrap().unwrap();
    assert_eq!(row.fields["publisherIcon"]["hash"], first.hash);
    // A book with an unknown publisher keeps its type icon.
    let other = source(&store, json!({"title":"D","publisher":"Elsewhere"}));
    assert_eq!(store.backfill_icon(&icons, &other.id, None).unwrap(), None);
    assert!(store.source(&other.id).unwrap().unwrap().fields.get("siteIcon").is_none());
}

#[test]
fn aggregators_never_give_a_journal_their_icon() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path().join("w")).unwrap();
    let icons = IconStore::new(dir.path().join("icons"));
    let web = Web::new(&[("https://pmc.ncbi.nlm.nih.gov/favicon.ico", "https://pmc.ncbi.nlm.nih.gov/favicon.ico", "image/svg+xml", svg("#05a"))]);
    let s = source(&store, json!({"title":"A","itemType":"journalArticle","containerTitle":"Nature","doi":"10.1/a","publisher":"Springer Nature"}));
    let icon = store.capture_source_icon(&icons, &s.id, "https://pmc.ncbi.nlm.nih.gov/articles/PMC1/", "", &[], &|u, w| web.fetch(u, w)).unwrap().unwrap();
    assert_eq!(store.source_icon(&s.id).unwrap(), Some(icon));
    assert_eq!(store.owner_icon("container", "title:nature").unwrap(), None);
    assert_eq!(store.owner_icon("publisher", "springer nature").unwrap(), None);
    assert!(store.owner_icon("site", "pmc.ncbi.nlm.nih.gov").unwrap().is_some());
}

#[test]
fn two_sites_with_the_same_icon_share_one_file() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path().join("w")).unwrap();
    let icons = IconStore::new(dir.path().join("icons"));
    let web = Web::new(&[
        ("https://a.test/favicon.ico", "https://a.test/favicon.ico", "image/svg+xml", svg("#0a0")),
        ("https://b.test/favicon.ico", "https://cdn.test/shared.svg", "image/svg+xml", svg("#0a0")),
    ]);
    let x = source(&store, json!({"title":"X"}));
    let y = source(&store, json!({"title":"Y"}));
    let a = store.capture_source_icon(&icons, &x.id, "https://a.test/", "", &[], &|u, w| web.fetch(u, w)).unwrap().unwrap();
    let b = store.capture_source_icon(&icons, &y.id, "https://b.test/", "", &[], &|u, w| web.fetch(u, w)).unwrap().unwrap();
    assert_eq!(a.hash, b.hash);
    let files = std::fs::read_dir(icons.dir().join(&a.hash[..2])).unwrap().count();
    assert_eq!(files, 2, "one 128 px and one 64 px file");
}

#[test]
fn a_doi_lands_on_the_publisher_host_whose_icon_the_source_takes() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path().join("w")).unwrap();
    let icons = IconStore::new(dir.path().join("icons"));
    let landing = br#"<html><head><link rel="manifest" href="/site.webmanifest"></head></html>"#.to_vec();
    let web = Web::new(&[
        ("https://doi.org/10.5555/x", "https://www.publisher.test/doi/10.5555/x", "text/html", landing),
        ("https://www.publisher.test/site.webmanifest", "https://www.publisher.test/site.webmanifest", "application/manifest+json", br#"{"icons":[{"src":"/i-192.svg","sizes":"192x192","type":"image/svg+xml"}]}"#.to_vec()),
        ("https://www.publisher.test/i-192.svg", "https://www.publisher.test/i-192.svg", "image/svg+xml", svg("#036")),
    ]);
    let s = source(&store, json!({"title":"Paper","itemType":"journalArticle","doi":"10.5555/x","containerTitle":"Journal of Tests"}));
    let icon = store.backfill_icon(&icons, &s.id, Some(&|u, w| web.fetch(u, w))).unwrap().unwrap();
    // The site is the publisher's, never doi.org.
    assert_eq!(store.owner_icon("site", "publisher.test").unwrap(), Some(icon.clone()));
    assert_eq!(store.owner_icon("site", "doi.org").unwrap(), None);
    assert_eq!(store.owner_icon("container", "title:journal of tests").unwrap(), Some(icon.clone()));
    // A later source from that journal reuses it without any request.
    let calls = web.calls.borrow().len();
    let t = source(&store, json!({"title":"Next","itemType":"journalArticle","doi":"10.5555/y","containerTitle":"Journal of Tests"}));
    assert_eq!(store.backfill_icon(&icons, &t.id, Some(&|u, w| web.fetch(u, w))).unwrap(), Some(icon));
    assert_eq!(web.calls.borrow().len(), calls);
    assert_eq!(site_key("https://dx.doi.org/10.1/x"), None);
}

#[test]
fn failed_candidates_fall_through_and_a_known_icon_whose_file_is_gone_is_refetched() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path().join("w")).unwrap();
    let icons = IconStore::new(dir.path().join("icons"));
    let web = Web::new(&[
        ("https://s.test/broken.svg", "https://s.test/broken.svg", "image/svg+xml", b"<html>Login</html>".to_vec()),
        ("https://s.test/favicon.ico", "https://s.test/favicon.ico", "image/svg+xml", svg("#888")),
    ]);
    let html = r#"<link rel="icon" href="/broken.svg"><link rel="icon" href="/missing.png" sizes="96x96">"#;
    let x = source(&store, json!({"title":"X"}));
    let icon = store.capture_source_icon(&icons, &x.id, "https://s.test/p", html, &[], &|u, w| web.fetch(u, w)).unwrap().unwrap();
    assert_eq!(*web.calls.borrow(), ["https://s.test/broken.svg", "https://s.test/missing.png", "https://s.test/favicon.ico"]);
    std::fs::remove_dir_all(icons.dir()).unwrap();
    let again = store.capture_source_icon(&icons, &x.id, "https://s.test/p", html, &[], &|u, w| web.fetch(u, w)).unwrap().unwrap();
    assert_eq!(again, icon);
    assert!(icons.contains(&icon.hash));
    // The browser's own data URL needs no fetch at all.
    let y = source(&store, json!({"title":"Y"}));
    let data = format!("data:image/svg+xml,{}", String::from_utf8(svg("#123")).unwrap().replace('#', "%23"));
    let extra = [link(&data, "browser", None, None)];
    assert!(store.capture_source_icon(&icons, &y.id, "https://new.test/", "", &extra, &|_, _| Err("offline".into())).unwrap().is_some());
}

#[test]
fn a_sweep_forgets_icons_whose_files_are_gone_and_keeps_those_in_use() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path().join("w")).unwrap();
    let icons = IconStore::new(dir.path().join("icons"));
    let red = key_favicons::normalise(&svg("#c00"), Some("image/svg+xml")).unwrap();
    let blue = key_favicons::normalise(&svg("#00c"), Some("image/svg+xml")).unwrap();
    icons.put(&red).unwrap();
    icons.put(&blue).unwrap();
    let (red_ref, blue_ref) = (IconRef::of(&red), IconRef::of(&blue));
    let a = source(&store, json!({"title": "A"}));
    let b = source(&store, json!({"title": "B"}));
    store.attach_icon(&a.id, &red_ref, Some("red.test")).unwrap();
    store.attach_icon(&b.id, &blue_ref, Some("blue.test")).unwrap();
    store.set_owner_icon("site", "blue.test", &blue_ref, Some("blue.test")).unwrap();
    // An icon row nothing uses any more.
    let gone = IconRef { hash: "f".repeat(64), tone: "plain".into() };
    store.set_owner_icon("site", "gone.test", &gone, None).unwrap();
    store.db().unwrap().execute("DELETE FROM icon_owners WHERE key = 'gone.test'", []).unwrap();
    // Blue's files were swept by another workspace.
    for size in [key_favicons::LARGE, key_favicons::SMALL] {
        std::fs::remove_file(icons.path(&blue.hash, size).unwrap()).unwrap();
    }
    assert_eq!(store.icons_in_use().unwrap().len(), 2);
    let report = store.sweep_icons(&icons, std::time::Duration::from_secs(3600)).unwrap();
    assert_eq!((report.forgotten, report.unused_rows, report.removed_files), (2, 2, 0));
    assert_eq!(store.source_icon(&a.id).unwrap(), Some(red_ref.clone()));
    assert_eq!(store.source_icon(&b.id).unwrap(), None, "the type icon shows; a refresh fetches it again");
    assert_eq!(store.owner_icon("site", "blue.test").unwrap(), None);
    assert!(store.source(&b.id).unwrap().unwrap().fields.get("siteIcon").is_none());
    assert!(icons.contains(&red.hash), "in use, kept");
}
