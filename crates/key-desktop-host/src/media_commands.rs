//! Web and media address imports and web clips, independent of a PDF service, windows or an
//! indexer. A media source's own commands (`store_media_*`) are org.key.media's; a video's
//! captions found on its page are read through it (`captions`), and skipped while it is off.
use key_store::{Result, Store};
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
fn field<T: DeserializeOwned>(args: &Value, key: &str) -> Result<T> {
    serde_json::from_value(args.get(key).cloned().unwrap_or(Value::Null))
        .map_err(|e| format!("Invalid {key}: {e}"))
}
fn html_arg(args: &Value) -> Result<String> {
    if let Some(html) = args.get("html").and_then(Value::as_str) {
        if html.len() > key_store::web_meta::MAX_HTML_BYTES {
            return Err("Page exceeds 8 MiB".into());
        }
        return Ok(html.into());
    }
    use std::io::Read;
    let path: String = field(args, "htmlPath")?;
    let mut bytes = Vec::new();
    std::fs::File::open(path)
        .map_err(|e| e.to_string())?
        .take((key_store::web_meta::MAX_HTML_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() > key_store::web_meta::MAX_HTML_BYTES {
        return Err("Page exceeds 8 MiB".into());
    }
    String::from_utf8(bytes).map_err(|e| e.to_string())
}
#[cfg(test)]
pub fn dispatch(store: &Store, command: &str, args: &Value) -> Option<Result<Value>> {
    dispatch_with_fetch(store, command, args, &|_| {
        Err("Network fetch unavailable in this context".into())
    }, &|_| Err("Media is turned off".into()))
}
pub fn dispatch_with_fetch(
    store: &Store,
    command: &str,
    args: &Value,
    fetch: &impl Fn(&str) -> Result<key_store::media::web_import::Resource>,
    captions: &dyn Fn(&str) -> Result<Vec<key_store::media::captions::Cue>>,
) -> Option<Result<Value>> {
    Some(match command {
        "store_source_import_url" => (|| {
            let url: String = field(args, "url")?;
            let title = field::<Option<String>>(args, "title")?.unwrap_or_else(|| url.clone());
            let origin = json!({"kind":"url","url":url});
            let source = if key_store::media::import::url_kind(&url)? == "video" {
                let source = store.import_media_video_url(&url, &title, origin)?;
                // A hosted video remains usable when a provider refuses metadata fetching.
                if let Ok(resource) = fetch(&url) {
                    if resource.mime.starts_with("text/html")
                        && resource.bytes.len() <= key_store::web_meta::MAX_HTML_BYTES
                    {
                        if let Ok(html) = std::str::from_utf8(&resource.bytes) {
                            if let Ok(extracted) = key_store::web_meta::extract(html, &url) {
                                store.reconcile(
                                    &source.id,
                                    &extracted.candidate,
                                    &json!({"kind":"video-page","url":url}),
                                    &[],
                                )?;
                                if store.media(&source.id)?.captions.is_empty() {
                                    if let Some(hint) =
                                        extracted.hints.iter().find(|h| h.kind == "captions")
                                    {
                                        if let Ok(captions) = fetch(&hint.url)
                                            .and_then(|r| {
                                                String::from_utf8(r.bytes)
                                                    .map_err(|e| e.to_string())
                                            })
                                            .and_then(|t| captions(&t))
                                        {
                                            let mut media = store.media(&source.id)?;
                                            media.captions = captions;
                                            store.save_media(&source.id, &media)?;
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                store.source(&source.id)?.ok_or("Video disappeared")?
            } else {
                key_store::media::import::public_url(&url)?;
                match fetch(&url) {
                    Ok(resource) => store.import_url_resource(&url, Some(&title), resource)?,
                    // A page that cannot be fetched now (offline, refused, gone) is still added
                    // as its link, as before snapshots, so a dropped address is never lost.
                    Err(_) => {
                        let mut candidate = key_store::web_meta::extract("", &url)?.candidate;
                        candidate.fields.insert("title".into(), json!(title));
                        store
                            .ingest(&key_store::ingest::IngestRequest {
                                candidate,
                                origin,
                                ..Default::default()
                            })?
                            .source
                            .ok_or("No imported source")?
                    }
                }
            };
            if let Some(collection) = field::<Option<String>>(args, "collectionId")? {
                store.set_membership(&collection, std::slice::from_ref(&source.id), true)?;
            }
            Ok(json!(store.source(&source.id)?))
        })(),
        "store_web_clip_import" => (|| {
            let url: String = field(args, "url")?;
            let html = html_arg(args)?;
            Ok(json!(store.import_web_html(&url, &html)?))
        })(),
        "store_web_meta_apply" => (|| {
            let url: String = field(args, "url")?;
            let html = html_arg(args)?;
            let id: String = field(args, "id")?;
            let extracted = key_store::web_meta::extract(&html, &url)?;
            if field::<Option<bool>>(args, "fresh")?.unwrap_or(false) {
                let mut patch = extracted.candidate.clean_fields();
                patch.insert(
                    "creators".into(),
                    json!(
                        extracted
                            .candidate
                            .clean_creators()
                            .iter()
                            .map(|c| &c.creator)
                            .collect::<Vec<_>>()
                    ),
                );
                store.update_source(&id, &patch)?;
                store.record_created(
                    &[(id.clone(), extracted.candidate.clone())],
                    &json!({"kind":"web-metadata","url":url}),
                )?;
            } else {
                store.reconcile(
                    &id,
                    &extracted.candidate,
                    &json!({"kind":"web-metadata","url":url}),
                    &[],
                )?;
            }
            Ok(json!(store.source(&id)?))
        })(),
        "store_web_meta_extract" => (|| {
            serde_json::to_value(key_store::web_meta::extract(
                &html_arg(args)?,
                &field::<String>(args, "url")?,
            )?)
            .map_err(|e| e.to_string())
        })(),
        _ => return None,
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn clipped_html_and_file_metadata() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path().join("store")).unwrap();
        let html = "<meta name=citation_title content=Article><meta name=citation_doi content=10.1234/clip><p>Readable text</p>";
        let clip = dispatch(
            &store,
            "store_web_clip_import",
            &json!({"url":"https://e.org/article","html":html}),
        )
        .unwrap()
        .unwrap();
        assert_eq!(clip["doi"], "10.1234/clip");
        assert!(std::path::Path::new(clip["filePath"].as_str().unwrap()).is_file());
        let path = dir.path().join("live.html");
        std::fs::write(&path, html).unwrap();
        let metadata = dispatch(
            &store,
            "store_web_meta_extract",
            &json!({"url":"https://e.org/article","htmlPath":path}),
        )
        .unwrap()
        .unwrap();
        assert_eq!(metadata["candidate"]["title"], "Article");
    }
    #[test]
    fn extension_academic_fixture_uses_shared_extraction() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path().join("store")).unwrap();
        let html = include_str!("../../../apps/key-office/extensions/key-browser/test/fixtures/academic.html");
        let path = dir.path().join("academic.html");
        std::fs::write(&path, html).unwrap();
        let source = dispatch(&store, "store_web_clip_import", &json!({"url":"https://publisher.test/article","htmlPath":path})).unwrap().unwrap();
        assert_eq!(source["title"], "A scholarly article");
        assert_eq!(source["doi"], "10.1234/example");
        assert_eq!(source["year"], 2024);
        assert_eq!(source["containerTitle"], "Journal of Fixtures");
        assert!(std::path::Path::new(source["filePath"].as_str().unwrap()).is_file());
    }
    #[test]
    fn imports_addresses_through_dispatch() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path().join("store")).unwrap();
        let video = dispatch(
            &store,
            "store_source_import_url",
            &json!({"url":"https://youtu.be/abcdefghijk"}),
        )
        .unwrap()
        .unwrap();
        assert_eq!(video["kind"], "video");
        let web = dispatch_with_fetch(
            &store,
            "store_source_import_url",
            &json!({"url":"https://example.org/article"}),
            &|url| {
                Ok(key_store::media::web_import::Resource {
                    url: url.into(),
                    mime: "text/html".into(),
                    bytes: b"<title>Page</title><p>Body</p>".to_vec(),
                })
            },
            &|_| Err("Media is turned off".into()),
        )
        .unwrap()
        .unwrap();
        assert_eq!(web["kind"], "web");
        // A page that cannot be fetched is still added, as its link.
        let offline = dispatch_with_fetch(
            &store,
            "store_source_import_url",
            &json!({"url":"https://example.org/gone"}),
            &|_| Err("Source server returned HTTP 404".into()),
            &|_| Err("Media is turned off".into()),
        )
        .unwrap()
        .unwrap();
        assert_eq!(offline["kind"], "web");
        assert_eq!(offline["url"], "https://example.org/gone");
        assert!(dispatch_with_fetch(
            &store,
            "store_source_import_url",
            &json!({"url":"file:///etc/hosts"}),
            &|_| Err("refused".into()),
            &|_| Err("Media is turned off".into()),
        )
        .unwrap()
        .is_err());
    }
    #[test]
    fn extraction_dispatch_and_media_left_to_the_plugin() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        assert!(dispatch(&store, "unknown", &json!({})).is_none());
        assert!(
            dispatch(
                &store,
                "store_web_meta_extract",
                &json!({"url":"https://e.org"})
            )
            .unwrap()
            .is_err()
        );
        let e = dispatch(&store,"store_web_meta_extract", &json!({"url":"https://e.org", "html":"<meta name=citation_title content=Article><meta name=citation_doi content=10.1234/x>"})).unwrap().unwrap();
        assert_eq!(e["candidate"]["title"], "Article");
        assert_eq!(e["identifiers"]["doi"], "10.1234/x");
        // A media source's own commands are org.key.media's.
        assert!(dispatch(&store, "store_media_get", &json!({"id":"v"})).is_none());
        // The host's real dispatch calls this module before legacy store commands.
        let routing = include_str!("library_store.rs");
        assert!(
            routing
                .contains("super::media_commands::dispatch_with_fetch(&self.store, command, args")
        );
    }
}
