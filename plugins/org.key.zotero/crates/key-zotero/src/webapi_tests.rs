// Sync through the Zotero Web API against a mock zotero.org on loopback (no real account).
use super::webapi::*;
use crate::{ImportOptions, ORIGIN, plugin};
use key_store::Store;
use serde_json::{Value as Json, json};
use std::{
    collections::BTreeMap,
    io::{Read, Write},
    net::TcpListener,
    sync::{Arc, Mutex},
};

const KEY: &str = "k3yk3yk3yk3yk3yk3yk3yk3y";

#[derive(Default)]
struct Lib {
    version: i64,
    items: BTreeMap<String, (i64, Json)>,
    collections: BTreeMap<String, (i64, Json)>,
    deleted: Vec<(i64, String)>,
    /// Requests as "METHOD path" (without the query).
    calls: Vec<String>,
    /// Answer the next request with 429 and Retry-After: 0.
    throttle_once: bool,
    patches: Vec<(String, Json)>,
}

impl Lib {
    fn bump(&mut self) -> i64 {
        self.version += 1;
        self.version
    }
    fn put(&mut self, key: &str, data: Json) {
        let v = self.bump();
        let mut data = data;
        data["key"] = json!(key);
        data["version"] = json!(v);
        self.items.insert(key.into(), (v, data));
    }
    fn collection(&mut self, key: &str, name: &str, parent: Option<&str>) {
        let v = self.bump();
        self.collections.insert(key.into(), (v, json!({"key": key, "name": name, "parentCollection": parent.map(Json::from).unwrap_or(Json::Bool(false))})));
    }
    fn delete(&mut self, key: &str) {
        let v = self.bump();
        self.items.remove(key);
        self.deleted.push((v, key.into()));
    }
}

struct Mock {
    lib: Arc<Mutex<Lib>>,
    base: String,
}

fn query(path: &str) -> BTreeMap<String, String> {
    path.split_once('?').map(|(_, q)| q.split('&').filter_map(|kv| kv.split_once('=')).map(|(k, v)| (k.to_string(), v.to_string())).collect()).unwrap_or_default()
}

fn answer(lib: &Mutex<Lib>, method: &str, path: &str, headers: &BTreeMap<String, String>, body: &str) -> (u16, Vec<(String, String)>, String) {
    let mut lib = lib.lock().unwrap();
    lib.calls.push(format!("{method} {}", path.split('?').next().unwrap()));
    if lib.throttle_once {
        lib.throttle_once = false;
        return (429, vec![("Retry-After".into(), "0".into())], String::new());
    }
    if headers.get("zotero-api-key").map(String::as_str) != Some(KEY) {
        return (403, vec![], "Forbidden".into());
    }
    let q = query(path);
    let version = vec![("Last-Modified-Version".to_string(), lib.version.to_string())];
    let route = path.split('?').next().unwrap();
    match (method, route) {
        ("GET", "/keys/current") => (200, vec![], json!({"key": KEY, "userID": 1, "username": "ada", "access": {"user": {"library": true, "write": true}, "groups": {"all": {"library": true, "write": false}}}}).to_string()),
        ("GET", "/users/1/groups") => (200, vec![], json!([{"id": 7, "data": {"name": "Lab"}}]).to_string()),
        ("GET", "/users/1/items") if q.get("format").map(String::as_str) == Some("versions") => {
            let since: i64 = q.get("since").and_then(|s| s.parse().ok()).unwrap_or(0);
            if headers.get("if-modified-since-version").and_then(|v| v.parse::<i64>().ok()).is_some_and(|v| v >= lib.version) {
                return (304, version, String::new());
            }
            let map: BTreeMap<&String, i64> = lib.items.iter().filter(|(_, (v, _))| *v > since).map(|(k, (v, _))| (k, *v)).collect();
            (200, version, json!(map).to_string())
        }
        ("GET", "/users/1/items") => {
            let keys: Vec<&str> = q.get("itemKey").map(|k| k.split(',').collect()).unwrap_or_default();
            assert!(keys.len() <= 50);
            let list: Vec<Json> = keys.iter().filter_map(|k| lib.items.get(*k)).map(|(v, d)| json!({"key": d["key"], "version": v, "data": d})).collect();
            (200, version, json!(list).to_string())
        }
        ("GET", "/users/1/collections") if q.get("format").map(String::as_str) == Some("versions") => {
            let since: i64 = q.get("since").and_then(|s| s.parse().ok()).unwrap_or(0);
            let map: BTreeMap<&String, i64> = lib.collections.iter().filter(|(_, (v, _))| *v > since).map(|(k, (v, _))| (k, *v)).collect();
            (200, version, json!(map).to_string())
        }
        ("GET", "/users/1/collections") => {
            let keys: Vec<&str> = q.get("collectionKey").map(|k| k.split(',').collect()).unwrap_or_default();
            let list: Vec<Json> = keys.iter().filter_map(|k| lib.collections.get(*k)).map(|(v, d)| json!({"key": d["key"], "version": v, "data": d})).collect();
            (200, version, json!(list).to_string())
        }
        ("GET", "/users/1/deleted") => {
            let since: i64 = q.get("since").and_then(|s| s.parse().ok()).unwrap_or(0);
            let items: Vec<&String> = lib.deleted.iter().filter(|(v, _)| *v > since).map(|(_, k)| k).collect();
            (200, version, json!({"items": items, "collections": []}).to_string())
        }
        ("PATCH", route) if route.starts_with("/users/1/items/") => {
            let key = route.trim_start_matches("/users/1/items/").to_string();
            let precondition: i64 = headers.get("if-unmodified-since-version").and_then(|v| v.parse().ok()).unwrap_or(-1);
            let Some((current, _)) = lib.items.get(&key).cloned() else { return (404, vec![], String::new()) };
            if precondition != current {
                return (412, version, String::new());
            }
            let patch: Json = serde_json::from_str(body).unwrap();
            lib.patches.push((key.clone(), patch.clone()));
            let v = lib.bump();
            let (_, data) = lib.items.get_mut(&key).unwrap();
            for (name, value) in patch.as_object().unwrap() {
                data[name] = value.clone();
            }
            data["version"] = json!(v);
            let data = data.clone();
            lib.items.insert(key, (v, data));
            (204, vec![("Last-Modified-Version".into(), v.to_string())], String::new())
        }
        other => panic!("unexpected {other:?}"),
    }
}

impl Mock {
    fn start() -> Mock {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        let lib = Arc::new(Mutex::new(Lib::default()));
        let shared = lib.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { continue };
                let mut raw = Vec::new();
                let mut buf = [0u8; 65536];
                loop {
                    let n = stream.read(&mut buf).unwrap_or(0);
                    if n == 0 {
                        break;
                    }
                    raw.extend_from_slice(&buf[..n]);
                    let text = String::from_utf8_lossy(&raw).to_string();
                    if let Some(end) = text.find("\r\n\r\n") {
                        let length = text[..end].lines().find_map(|l| l.to_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0))).unwrap_or(0);
                        if raw.len() >= end + 4 + length {
                            break;
                        }
                    }
                }
                let text = String::from_utf8_lossy(&raw).to_string();
                let (head, body) = text.split_once("\r\n\r\n").unwrap_or((&text, ""));
                let mut lines = head.lines();
                let first: Vec<&str> = lines.next().unwrap_or("").split_whitespace().collect();
                let headers: BTreeMap<String, String> = lines.filter_map(|l| l.split_once(':')).map(|(n, v)| (n.trim().to_lowercase(), v.trim().to_string())).collect();
                let (status, extra, body) = answer(&shared, first[0], first[1], &headers, body);
                let mut out = format!("HTTP/1.1 {status} X\r\nContent-Length: {}\r\nConnection: close\r\n", body.len());
                for (n, v) in extra {
                    out.push_str(&format!("{n}: {v}\r\n"));
                }
                out.push_str("\r\n");
                out.push_str(&body);
                let _ = stream.write_all(out.as_bytes());
            }
        });
        let mock = Mock { lib, base };
        {
            let mut lib = mock.lib.lock().unwrap();
            lib.collection("COLL1", "Thesis", None);
            lib.collection("COLL2", "Chapter", Some("COLL1"));
            lib.put("ITEM1", json!({"itemType": "journalArticle", "title": "Health versus income", "publicationTitle": "Social Science & Medicine", "date": "2022", "DOI": "", "creators": [{"creatorType": "author", "firstName": "Marco", "lastName": "Palma"}], "tags": [{"tag": "covid"}], "collections": ["COLL2"], "dateAdded": "2024-01-02T03:04:05Z"}));
            lib.put("ATT1", json!({"itemType": "attachment", "parentItem": "ITEM1", "linkMode": "linked_file", "contentType": "application/pdf", "title": "PDF", "path": "/nowhere/paper.pdf"}));
            lib.put("ANN1", json!({"itemType": "annotation", "parentItem": "ATT1", "annotationType": "highlight", "annotationText": "A highlighted sentence", "annotationComment": "Worth citing", "annotationColor": "#ffd400", "annotationPosition": "{\"pageIndex\":2}", "annotationSortIndex": "00002"}));
            lib.put("NOTE1", json!({"itemType": "note", "parentItem": "ITEM1", "note": "<p><strong>Bold</strong> idea</p>"}));
            lib.put("ITEM2", json!({"itemType": "book", "title": "A Book", "creators": [], "tags": [], "collections": []}));
        }
        mock
    }
    fn calls(&self) -> Vec<String> {
        std::mem::take(&mut self.lib.lock().unwrap().calls)
    }
}

fn source(store: &Store, key: &str) -> Option<key_store::Source> {
    store.origin_index(ORIGIN).unwrap().get(key).and_then(|(id, _)| store.source(id).unwrap())
}

fn setup(mock: &Mock) -> (tempfile::TempDir, Store) {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let probe = probe(Some(&store), &HttpWebTransport, Some(KEY), Some(&mock.base));
    assert_eq!(probe.connection, Some(plugin::Connection::Ok), "{:?}", probe.message);
    assert_eq!(probe.libraries.iter().map(|l| (l.name.as_str(), l.editable)).collect::<Vec<_>>(), vec![("My Library", true), ("Lab", false)]);
    configure(
        &store,
        WebConfigure { library: Some(probe.libraries[0].clone()), user_id: probe.user_id, base_url: Some(mock.base.clone()), options: Some(ImportOptions::default()), ..Default::default() },
        true,
    )
    .unwrap();
    mock.calls();
    (dir, store)
}

fn run(store: &Store) -> plugin::Outcome {
    sync(store, &HttpWebTransport, Some(KEY), false, &|_| {}).unwrap()
}

#[test]
fn syncs_incrementally_writes_back_with_versions_and_waits_when_asked() {
    let mock = Mock::start();
    let (_dir, store) = setup(&mock);

    // First run: the whole library, assembled into items with their files, notes and highlights.
    let first = run(&store);
    assert!(first.ran, "{:?}", first.message);
    let report = first.report.unwrap();
    assert_eq!((report.added, report.collections), (2, 2));
    let article = source(&store, "ITEM1").unwrap();
    assert_eq!(article.title(), "Health versus income");
    assert_eq!(article.fields["containerTitle"], "Social Science & Medicine");
    assert_eq!(article.fields["filePath"], "/nowhere/paper.pdf");
    let bodies: Vec<String> = store.notes(&article.id).unwrap().into_iter().map(|n| n.body).collect();
    assert!(bodies.iter().any(|b| b.contains("**Bold** idea")) && bodies.iter().any(|b| b.contains("A highlighted sentence")), "{bodies:?}");

    // Nothing changed: one conditional request answered 304.
    mock.calls();
    assert!(!run(&store).ran);
    assert_eq!(mock.calls(), vec!["GET /users/1/items"]);

    // A change, a deletion and a throttled request (Retry-After: 0, slept and repeated).
    {
        let mut lib = mock.lib.lock().unwrap();
        let (_, mut data) = lib.items["ITEM2"].clone();
        data["title"] = json!("A Book, Revised");
        lib.put("ITEM2", data);
        lib.delete("NOTE1");
        lib.throttle_once = true;
    }
    let second = run(&store);
    assert!(second.ran, "{:?}", second.message);
    assert_eq!(source(&store, "ITEM2").unwrap().title(), "A Book, Revised");
    let calls = mock.calls();
    assert_eq!(calls.iter().filter(|c| *c == "GET /users/1/items").count(), 3, "{calls:?}");
    assert!(calls.contains(&"GET /users/1/deleted".to_string()));
    let article = source(&store, "ITEM1").unwrap();
    assert!(!store.notes(&article.id).unwrap().iter().any(|n| n.body.contains("**Bold** idea")));

    // Writing back: turned on, then a Key edit goes to Zotero with the item's version.
    configure(&store, WebConfigure { write_back: Some(true), write_back_all: Some(true), ..Default::default() }, true).unwrap();
    run(&store);
    let id = source(&store, "ITEM1").unwrap().id;
    store.update_source(&id, json!({"title": "Health and income"}).as_object().unwrap()).unwrap();
    let pushed = run(&store).report.unwrap();
    assert_eq!(pushed.pushed, 1, "{pushed:?}");
    let patches = mock.lib.lock().unwrap().patches.clone();
    assert_eq!(patches.last().unwrap(), &("ITEM1".to_string(), json!({"title": "Health and income"})));

    // Changed in both: Key keeps its value and lists the conflict with its key; settling it
    // for Zotero brings Zotero's value in.
    {
        let mut lib = mock.lib.lock().unwrap();
        let (_, mut data) = lib.items["ITEM2"].clone();
        data["title"] = json!("Zotero's Title");
        lib.put("ITEM2", data);
    }
    let id2 = source(&store, "ITEM2").unwrap().id;
    store.update_source(&id2, json!({"title": "Key's Title"}).as_object().unwrap()).unwrap();
    let report = run(&store).report.unwrap();
    let conflict = report.conflicts.iter().find(|c| c.key.as_deref() == Some("ITEM2")).expect("a conflict on ITEM2");
    assert_eq!(conflict.name.as_deref(), Some("f:title"));
    assert_eq!(source(&store, "ITEM2").unwrap().title(), "Key's Title");
    crate::resolve(&store, &[("ITEM2".into(), "f:title".into(), "zotero".into())]).unwrap();
    sync(&store, &HttpWebTransport, Some(KEY), true, &|_| {}).unwrap();
    assert_eq!(source(&store, "ITEM2").unwrap().title(), "Zotero's Title");
}

#[test]
fn one_route_at_a_time_and_switching_keeps_the_items() {
    let mock = Mock::start();
    let (_dir, store) = setup(&mock);
    run(&store);
    assert_eq!(route(&store), Some("webApi"));
    let before = store.origin_index(ORIGIN).unwrap();

    // Choosing the plugin turns the Web API off; choosing the Web API again fetches afresh and
    // links the same sources by their Zotero keys: nothing is added twice.
    plugin::configure(&store, plugin::Configure { token: Some("t".repeat(48)), ..Default::default() }).unwrap();
    assert_eq!(route(&store), Some("plugin"));
    assert!(!configured(&store));
    configure(&store, WebConfigure::default(), true).unwrap();
    assert_eq!(route(&store), Some("webApi"));
    assert!(!plugin::configured(&store));
    let again = run(&store).report.unwrap();
    assert_eq!(again.added, 0, "{again:?}");
    assert_eq!(store.origin_index(ORIGIN).unwrap().len(), before.len());

    // A wrong key is refused clearly.
    let refused = sync(&store, &HttpWebTransport, Some("wrong"), true, &|_| {}).unwrap();
    assert_eq!(refused.connection, Some(plugin::Connection::Unpaired));
    // Without a key there is nothing to send.
    assert_eq!(sync(&store, &HttpWebTransport, None, true, &|_| {}).unwrap().connection, Some(plugin::Connection::Unpaired));
}
