// org.key.feeds over a workspace host's real seams (docs/architecture/plugin-packages.md,
// "Tests"): the plugin with the host's `web.openalex` provider (web search's OpenAlex client on
// recorded answers) and the Inbox commands, which are org.key.library's (its package beside
// this one, as a workspace host runs them). The host
// compiles this file under cfg(test) from its generated registration list (plugins.rs).
mod tests {
    use crate::backend::web_search::tests::{Recorded, fixture};
    use key_feeds::{
        Feeds, Web,
        net::{Response, Transport},
        subscriptions::{Check, SubscriptionInput, Subscriptions},
    };
    use key_store::Store;
    use serde_json::{Map, Value as Json, json};
    use std::sync::{Arc, Mutex, Mutex as StdMutex};
    use url::Url;

    type Seen = Arc<StdMutex<Vec<(String, Vec<(String, String)>)>>>;

    /// A feed server: a page that links to a feed, the feed (with an ETag), and a 503.
    fn feeds_with(openalex: impl Fn(&Url) -> (u16, String) + Send + Sync + 'static) -> (tempfile::TempDir, Feeds, Seen, Arc<Mutex<Vec<Url>>>) {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let oa_urls: Arc<Mutex<Vec<Url>>> = Default::default();
        let record = oa_urls.clone();
        let (_calls, web) = Recorded::routed(move |url| {
            record.lock().unwrap().push(url.clone());
            openalex(url)
        })
        .search();
        let seen: Seen = Default::default();
        let log = seen.clone();
        let transport: Box<Transport> = Box::new(move |_base, url, headers, _cancel| {
            log.lock().unwrap().push((url.to_string(), headers.iter().map(|(n, v)| (n.to_string(), v.to_string())).collect()));
            let conditional = headers.iter().any(|(n, v)| *n == "if-none-match" && *v == "\"v1\"");
            let (status, headers, body): (u16, Vec<(String, String)>, String) = match url.path() {
                "/toc" => (200, vec![], r#"<html><head><link rel="alternate" type="application/rss+xml" href="/rss.xml"></head></html>"#.into()),
                "/rss.xml" if conditional => (304, vec![], String::new()),
                "/rss.xml" => (200, vec![("ETag".into(), "\"v1\"".into())], include_str!("../crates/key-feeds/src/fixtures/journal-toc.rss").into()),
                "/down.xml" => (503, vec![("Retry-After".into(), "120".into())], String::new()),
                "/entrez/eutils/esearch.fcgi" => (200, vec![], include_str!("../crates/key-feeds/src/fixtures/pubmed-esearch.json").into()),
                "/entrez/eutils/esummary.fcgi" => (200, vec![], include_str!("../crates/key-feeds/src/fixtures/pubmed-esummary.json").into()),
                _ => (404, vec![], String::new()),
            };
            Ok(Response { status, headers, body: body.into_bytes() })
        });
        let feeds = Feeds::with(store, Web::new(Some(crate::backend::seams::openalex(Arc::new(web)))), transport);
        (dir, feeds, seen, oa_urls)
    }

    fn call(feeds: &Feeds, command: &str, args: Json) -> Json {
        // The Inbox is org.key.library's: its package over the same workspace store.
        let library = key_plugin::Plugins::new(vec![key_library_app::plugin()], key_plugin::Host::new(feeds.store().clone()));
        let result = key_feeds::dispatch(feeds, command, &args).or_else(|| library.dispatch(command, &args)).unwrap();
        library.stop_all();
        match result {
            Ok(v) => v,
            Err(e) => panic!("{command}: {e}"),
        }
    }

    #[test]
    fn subscribes_from_a_page_address_then_asks_conditionally() {
        let (_dir, feeds, seen, _) = feeds_with(|_| (404, "{}".into()));
        let out = call(&feeds, "feeds_subscribe", json!({ "kind": "rss", "config": { "url": "journal.example.org/toc" } }));
        assert_eq!(out["added"], 2);
        let s = &out["subscription"];
        assert_eq!((s["title"].as_str(), s["config"]["url"].as_str()), (Some("Nature Methods: latest research"), Some("https://journal.example.org/rss.xml")));
        assert_eq!(s["etag"], "\"v1\"");
        // Unchanged: a 304, nothing new, no error.
        let refreshed = call(&feeds, "feeds_refresh", json!({ "id": s["id"] }));
        assert_eq!((refreshed["added"].as_u64(), refreshed["errors"].as_array().map(Vec::len)), (Some(0), Some(0)));
        let last = seen.lock().unwrap().last().cloned().unwrap();
        assert!(last.1.iter().any(|(n, v)| n == "if-none-match" && v == "\"v1\""));
        let items = call(&feeds, "inbox_items", json!({ "view": "unread" }));
        assert_eq!(items["total"], 2);
        assert_eq!(items["items"][0]["work"]["doi"], "10.1038/s41592-025-01234-5");
        // Following it again is the same subscription.
        assert_eq!(call(&feeds, "feeds_subscribe", json!({ "kind": "rss", "config": { "url": "https://journal.example.org/rss.xml" } }))["existed"], true);
    }

    #[test]
    fn a_failing_feed_backs_off_and_honours_retry_after() {
        let (_dir, feeds, _, _) = feeds_with(|_| (404, "{}".into()));
        let saved = feeds.store().save_feed_subscription(&SubscriptionInput { kind: "rss".into(), title: Some("Down".into()), config: json!({ "url": "https://x.example/down.xml" }).as_object().cloned(), ..Default::default() }).unwrap();
        let out = call(&feeds, "feeds_refresh", json!({ "id": saved.id }));
        assert!(out["errors"][0]["error"].as_str().unwrap().contains("limiting"));
        let s = feeds.store().feed_subscription(&saved.id).unwrap().unwrap();
        assert_eq!(s.failures, 1);
        assert!(s.next_at.unwrap() - s.checked_at.unwrap() >= 120_000);
    }

    #[test]
    fn follows_authors_journals_topics_searches_and_citations_through_openalex() {
        let body = fixture("openalex-search.json").to_string();
        let (_dir, feeds, _, urls) = feeds_with(move |_| (200, body.clone()));
        let store = feeds.store().clone();
        // A follow also wakes a background check, which may ask OpenAlex in between the calls
        // below (sooner or later under load), so each request is found by what it asked.
        let asked = |want: &dyn Fn(&std::collections::HashMap<String, String>) -> bool| -> Vec<std::collections::HashMap<String, String>> {
            urls.lock().unwrap().iter().map(Recorded::query).filter(|q| want(q)).collect()
        };
        let filter = |q: &std::collections::HashMap<String, String>| q.get("filter").cloned().unwrap_or_default();
        let out = call(&feeds, "feeds_subscribe", json!({ "kind": "author", "title": "Ashish Vaswani", "config": { "openalexId": "https://openalex.org/A5001" } }));
        assert_eq!(out["added"], 3);
        let q = asked(&|q| filter(q) == "author.id:A5001").remove(0);
        assert_eq!((q["filter"].as_str(), q["sort"].as_str(), q["per-page"].as_str()), ("author.id:A5001", "publication_date:desc", "25"));
        assert!(q["select"].split(",").any(|f| f == "publication_date"));
        assert!(q.contains_key("mailto"), "the polite pool");
        // A second check asks only for recent works; the same works are not repeated.
        let id = out["subscription"]["id"].clone();
        assert_eq!(call(&feeds, "feeds_refresh", json!({ "id": id }))["added"], 0);
        assert!(!asked(&|q| filter(q).starts_with("author.id:A5001,from_publication_date:")).is_empty(), "{:?}", asked(&|_| true));
        // A saved web search with its filters, a journal and a topic.
        call(&feeds, "feeds_subscribe", json!({ "kind": "openalex", "title": "attention", "config": { "query": "attention", "filters": { "yearFrom": 2020, "openAccess": true } } }));
        let q = asked(&|q| q.get("search").map(String::as_str) == Some("attention")).remove(0);
        assert_eq!((q["search"].as_str(), q["filter"].as_str()), ("attention", "publication_year:2020-,is_oa:true"));
        call(&feeds, "feeds_subscribe", json!({ "kind": "venue", "config": { "openalexId": "S137773608" } }));
        call(&feeds, "feeds_subscribe", json!({ "kind": "topic", "config": { "openalexId": "F17" } }));
        assert!(!asked(&|q| filter(q) == "primary_location.source.id:S137773608").is_empty());
        assert!(!asked(&|q| filter(q) == "primary_topic.field.id:17").is_empty());
        // New works citing a collection's sources.
        let collection = store.create_collection("Reading group", None, None).unwrap();
        let mut fields = Map::new();
        fields.insert("title".into(), json!("Mine"));
        fields.insert("openalexId".into(), json!("W42"));
        store.insert_source(key_store::SourceInput { kind: "reference".into(), fields, collections: vec![collection.id.clone()], ..Default::default() }).unwrap();
        let out = call(&feeds, "feeds_subscribe", json!({ "kind": "citing", "title": "Citing Reading group", "config": { "collectionId": collection.id } }));
        assert_eq!(out["error"], Json::Null);
        // By what was asked, not where: a background check after a follow may ask in between.
        assert!(urls.lock().unwrap().iter().any(|u| Recorded::query(u)["filter"] == "cites:W42"));
        // Every work is one item, whichever subscriptions found it.
        let items = call(&feeds, "inbox_items", json!({}));
        assert_eq!(items["total"], 3);
        assert_eq!(items["items"][0]["subscriptionIds"].as_array().unwrap().len(), 5);
        // Triage: add one to the library; it goes on the reading list.
        let item = items["items"][0]["id"].clone();
        let source = store.insert_source(key_store::SourceInput { kind: "reference".into(), fields: json!({ "title": "Added" }).as_object().cloned().unwrap(), ..Default::default() }).unwrap();
        call(&feeds, "inbox_added", json!({ "id": item, "sourceId": source.id }));
        let after = call(&feeds, "inbox_items", json!({}));
        let added = after["items"].as_array().unwrap().iter().find(|i| i["id"] == item).unwrap().clone();
        assert_eq!((added["added"].as_bool(), added["read"].as_bool(), added["inLibrary"].as_str()), (Some(true), Some(true), Some("added")));
        assert!(store.reading(&source.id).unwrap().manual);
        assert_eq!(call(&feeds, "inbox_counts", json!({}))["unread"], 2);
        // The old name answers as the Inbox's command.
        assert_eq!(call(&feeds, "feeds_counts", json!({}))["unread"], 2);
    }

    #[test]
    fn opml_round_trips_and_the_poller_rests_offline() {
        let (_dir, feeds, _, _) = feeds_with(|_| (404, "{}".into()));
        call(&feeds, "feeds_subscribe", json!({ "kind": "rss", "config": { "url": "https://journal.example.org/rss.xml" } }));
        feeds.store().save_feed_subscription(&SubscriptionInput { kind: "author".into(), title: Some("Ada".into()), config: json!({ "orcid": "0000-0001" }).as_object().cloned(), ..Default::default() }).unwrap();
        let text = call(&feeds, "feeds_opml_export", json!({}))["text"].as_str().unwrap().to_string();
        // One follow's OPML: only it.
        let ada = feeds.store().feed_subscriptions().unwrap().into_iter().find(|s| s.kind == "author").unwrap();
        let one = call(&feeds, "feeds_opml_export", json!({ "ids": [ada.id] }));
        assert_eq!(one["count"], 1);
        assert!(one["text"].as_str().unwrap().contains("Ada") && !one["text"].as_str().unwrap().contains("journal.example.org"));
        for s in feeds.store().feed_subscriptions().unwrap() {
            call(&feeds, "feeds_unsubscribe", json!({ "id": s.id }));
        }
        assert_eq!(call(&feeds, "inbox_items", json!({}))["total"], 0);
        assert_eq!(call(&feeds, "feeds_opml_import", json!({ "text": text })), json!({ "added": 2, "existing": 0 }));
        assert_eq!(call(&feeds, "feeds_opml_import", json!({ "text": text })), json!({ "added": 0, "existing": 2 }));
        let kinds: Vec<String> = feeds.store().feed_subscriptions().unwrap().into_iter().map(|s| s.kind).collect();
        assert_eq!(kinds, ["rss", "author"]);
        assert_eq!(call(&feeds, "feeds_environment", json!({ "online": false })), json!({ "paused": true }));
        assert!(feeds.paused());
        call(&feeds, "feeds_environment", json!({ "online": true, "lowPower": false }));
        assert!(!feeds.paused());
    }

    fn routed_openalex(url: &Url) -> (u16, String) {
        let body = match url.path().rsplit('/').next().unwrap_or("") {
            "sources" => include_str!("../crates/key-feeds/src/fixtures/openalex-sources.json").to_string(),
            "authors" => include_str!("../crates/key-feeds/src/fixtures/openalex-authors.json").into(),
            "topics" => include_str!("../crates/key-feeds/src/fixtures/openalex-topics.json").into(),
            _ => fixture("openalex-search.json").to_string(),
        };
        (200, body)
    }

    #[test]
    fn suggests_journals_people_and_topics_then_previews_before_following() {
        let (_dir, feeds, _, urls) = feeds_with(routed_openalex);
        let out = call(&feeds, "feeds_suggest", json!({ "query": "journal of ecology" }));
        let journal = &out["journals"][0];
        assert_eq!((journal["title"].as_str(), journal["config"]["openalexId"].as_str(), journal["publisher"].as_str()), (Some("Journal of Ecology"), Some("S11271929"), Some("Wiley")));
        assert_eq!((journal["issn"].as_str(), journal["worksCount"].as_i64(), journal["following"].as_bool()), (Some("0022-0477"), Some(10970), Some(false)));
        assert_eq!(out["people"][0]["affiliation"], "Canadian Institute for Advanced Research");
        assert_eq!(out["people"][0]["orcid"], "0000-0002-9322-3515");
        assert_eq!(out["people"][2]["affiliation"], Json::Null);
        assert_eq!(out["topics"][0]["config"]["openalexId"], "T10341");
        assert_eq!(out["searches"][0]["kind"], "openalex");
        assert_eq!(out["searches"][1]["kind"], "pubmed");
        let sources = urls.lock().unwrap().iter().find(|u| u.path().ends_with("/sources")).cloned().unwrap();
        assert_eq!(Recorded::query(&sources)["search"], "journal of ecology");
        assert!(Recorded::query(&sources).contains_key("mailto"), "the polite pool");
        assert_eq!(call(&feeds, "feeds_suggest", json!({ "query": "journal.example.org/toc" }))["address"], true);
        let arxiv = call(&feeds, "feeds_suggest", json!({ "query": "machine learning" }));
        assert_eq!(arxiv["arxiv"][0]["config"]["url"], "https://rss.arxiv.org/rss/cs.LG");

        // The journal's preview: its latest works, how often it publishes, and its own feed.
        let mut config = journal["config"].as_object().cloned().unwrap();
        config.insert("homepage".into(), json!("https://journal.example.org/toc"));
        let preview = call(&feeds, "feeds_preview", json!({ "kind": "venue", "config": config }));
        assert_eq!(preview["items"].as_array().unwrap().len(), 3);
        assert_eq!((preview["perYear"].as_i64(), preview["alternative"]["url"].as_str()), (Some(3), Some("https://journal.example.org/rss.xml")));
        let works = urls.lock().unwrap().iter().rev().find(|u| u.path().ends_with("/works")).cloned().unwrap();
        assert!(Recorded::query(&works)["filter"].starts_with("primary_location.source.id:S11271929,from_publication_date:"));
        // A page's feed, previewed before it is followed: nothing is stored.
        let page = call(&feeds, "feeds_preview", json!({ "kind": "rss", "config": { "url": "journal.example.org/toc" } }));
        assert_eq!((page["title"].as_str(), page["config"]["url"].as_str(), page["items"].as_array().map(Vec::len)), (Some("Nature Methods: latest research"), Some("https://journal.example.org/rss.xml"), Some(2)));
        assert!(feeds.store().feed_subscriptions().unwrap().is_empty());
        // Followed: the suggestion says so.
        call(&feeds, "feeds_subscribe", json!({ "kind": "venue", "title": "Journal of Ecology", "config": journal["config"] }));
        assert_eq!(call(&feeds, "feeds_suggest", json!({ "query": "journal of ecology" }))["journals"][0]["following"], true);
    }

    #[test]
    fn follows_a_pubmed_search() {
        let (_dir, feeds, seen, _) = feeds_with(|_| (404, "{}".into()));
        let out = call(&feeds, "feeds_subscribe", json!({ "kind": "pubmed", "title": "PubMed: coral bleaching", "config": { "query": "coral bleaching" } }));
        assert_eq!((out["added"].as_u64(), out["error"].clone()), (Some(3), Json::Null));
        let search = seen.lock().unwrap().iter().find(|(u, _)| u.contains("esearch")).cloned().unwrap().0;
        assert!(search.contains("term=coral+bleaching") && search.contains("sort=pub_date") && search.contains("tool=Key"), "{search}");
        let items = call(&feeds, "inbox_items", json!({}));
        assert!(items["items"].as_array().unwrap().iter().all(|i| i["work"]["ids"]["pmid"].is_string()));
        let preview = call(&feeds, "feeds_preview", json!({ "kind": "pubmed", "config": { "query": "coral bleaching" } }));
        assert_eq!(preview["following"], true);
        assert!(preview["perYear"].as_i64().unwrap() > 0);
    }

    #[test]
    fn saves_a_web_result_to_the_inbox_and_says_where_it_stands() {
        let (_dir, feeds, _, _) = feeds_with(|_| (404, "{}".into()));
        let hit = json!({ "provider": "openalex", "providerId": "W9", "title": "Attention over long sequences", "authors": ["A B"], "year": 2025, "doi": "10.7/long", "ids": { "openalex": "W9" }, "key": "doi:10.7/long", "foundBy": ["openalex"], "rank": 0 });
        assert_eq!(call(&feeds, "inbox_state", json!({ "works": [hit] }))[0]["state"], "none");
        let out = call(&feeds, "inbox_save", json!({ "work": hit, "origin": { "kind": "web-search", "label": "long attention", "query": "long attention" } }));
        assert_eq!((out["state"].as_str(), out["existed"].as_bool()), (Some("inbox"), Some(false)));
        assert_eq!(call(&feeds, "inbox_state", json!({ "works": [hit] }))[0]["state"], "inbox");
        let saved = call(&feeds, "inbox_items", json!({ "view": "saved" }));
        assert_eq!(saved["items"][0]["origin"]["label"], "long attention");
        assert_eq!(call(&feeds, "inbox_counts", json!({}))["unread"], 0);
        assert_eq!(call(&feeds, "inbox_items", json!({ "savedByYou": true }))["total"], 1);
    }

    #[test]
    fn explains_failures_and_adds_new_items_to_a_chosen_collection() {
        let (_dir, feeds, _, _) = feeds_with(|_| (404, "{}".into()));
        let store = feeds.store().clone();
        let down = store.save_feed_subscription(&SubscriptionInput { kind: "rss".into(), title: Some("Down".into()), config: json!({ "url": "https://x.example/down.xml" }).as_object().cloned(), ..Default::default() }).unwrap();
        call(&feeds, "feeds_refresh", json!({ "id": down.id }));
        assert_eq!(call(&feeds, "feeds_subscriptions", json!({}))[0]["problem"], "limited");
        let collection = store.create_collection("From the journal", None, None).unwrap();
        // The first check's backlog is not added.
        call(&feeds, "feeds_subscribe", json!({ "kind": "rss", "config": { "url": "https://journal.example.org/rss.xml", "autoCollection": collection.id } }));
        assert!(call(&feeds, "inbox_items", json!({}))["items"].as_array().unwrap().iter().all(|i| i["added"] == false));
        // Later checks: what is new goes into the collection.
        let (_dir2, later, _, _) = feeds_with(|_| (404, "{}".into()));
        let store = later.store().clone();
        let collection = store.create_collection("From the journal", None, None).unwrap();
        let config = json!({ "url": "https://journal.example.org/rss.xml", "autoCollection": collection.id });
        let s = store.save_feed_subscription(&SubscriptionInput { kind: "rss".into(), title: Some("J".into()), config: config.as_object().cloned(), ..Default::default() }).unwrap();
        store.record_feed_check(&s.id, &Check { ok: true, ..Default::default() }).unwrap();
        assert_eq!(call(&later, "feeds_refresh", json!({ "id": s.id }))["added"], 2);
        let items = call(&later, "inbox_items", json!({}));
        assert!(items["items"].as_array().unwrap().iter().all(|i| i["added"] == true && i["inLibrary"].is_string()), "{items}");
    }

    /// With feeds turned off the Inbox is whole: saving a clip or a web result to it, listing,
    /// triaging, counting and adding to the library are the library's commands, answered
    /// before (and never by) the plugin packages.
    #[test]
    fn the_inbox_works_with_feeds_turned_off() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let plugins = key_plugin::Plugins::new(vec![key_feeds::plugin(), key_library_app::plugin()], key_plugin::Host::new(store.clone()));
        plugins.set_disabled(&["org.key.feeds".into()]);
        assert!(plugins.dispatch("feeds_subscriptions", &json!({})).unwrap().is_err());
        let inbox = |command: &str, args: Json| -> Json {
            assert!(!key_feeds::plugin().answers(command), "{command} is not the feeds plugin's");
            match plugins.dispatch(command, &args).unwrap_or_else(|| panic!("{command} is the library's")) {
                Ok(v) => v,
                Err(e) => panic!("{command}: {e}"),
            }
        };
        let clip = json!({ "title": "Sleep spindles and overnight memory", "doi": "10.1/spindles", "authors": ["Ana Ruiz"], "year": 2026, "landingUrl": "https://journal.example.org/spindles" });
        let saved = inbox("inbox_save", json!({ "work": clip, "origin": { "kind": "clip", "label": "a web page", "url": "https://journal.example.org/spindles" } }));
        assert_eq!((saved["state"].as_str(), saved["existed"].as_bool()), (Some("inbox"), Some(false)));
        assert_eq!(inbox("inbox_state", json!({ "works": [clip] }))[0]["state"], "inbox");
        let page = inbox("inbox_items", json!({ "view": "saved", "savedByYou": true }));
        assert_eq!(page["total"], 1);
        let id = page["items"][0]["id"].as_str().unwrap().to_string();
        assert_eq!(page["items"][0]["origin"]["kind"], "clip");
        assert_eq!(inbox("inbox_set", json!({ "ids": [id], "saved": false })), 1);
        assert_eq!(inbox("feeds_set", json!({ "ids": [id], "read": false })), 1, "the old name still answers");
        assert_eq!(inbox("inbox_counts", json!({ "since": 0 }))["unread"], 1);
        assert_eq!(inbox("inbox_mark_read", json!({})), 1);
        // The library's own purge (its daily job) runs with feeds off; nothing is old yet.
        assert_eq!(inbox("inbox_purge", json!({})), 0);
        assert_eq!(inbox("inbox_items", json!({}))["total"], 1);
        let added = inbox("inbox_add", json!({ "ids": [id] }));
        assert_eq!(added["added"].as_array().map(Vec::len), Some(1));
        assert!(inbox("inbox_items", json!({}))["items"][0]["inLibrary"].is_string(), "in the library now");
    }
}
