//! Media command boundary, independent of a PDF service, windows or an indexer.
use key_store::{Store, Result};
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
fn field<T: DeserializeOwned>(args: &Value, key: &str) -> Result<T> {
    serde_json::from_value(args.get(key).cloned().unwrap_or(Value::Null)).map_err(|e| format!("Invalid {key}: {e}"))
}
pub fn dispatch(store: &Store, command: &str, args: &Value) -> Option<Result<Value>> {
    Some(match command {
        "store_media_import_file" => (|| { let source=store.import_media_file(std::path::Path::new(&field::<String>(args,"path")?), field::<Option<String>>(args,"title")?.as_deref(),json!({"kind":"media-file"}))?;if let Some(collection)=field::<Option<String>>(args,"collectionId")? {store.set_membership(&collection,std::slice::from_ref(&source.id),true)?;} Ok(json!(store.source(&source.id)?)) })(),
        "store_source_import_url" => (|| {
            let url:String=field(args,"url")?;let title=field::<Option<String>>(args,"title")?.unwrap_or_else(||url.clone());
            let origin=json!({"kind":"url","url":url});
            let source=if key_store::media::import::url_kind(&url)?=="video" {store.import_media_video_url(&url,&title,origin)?} else {
                let mut candidate=key_store::web_meta::extract("",&url)?.candidate;candidate.fields.insert("title".into(),json!(title));
                store.ingest(&key_store::ingest::IngestRequest{candidate,origin,..Default::default()})?.source.ok_or("No imported source")?
            };
            if let Some(collection)=field::<Option<String>>(args,"collectionId")? {store.set_membership(&collection,std::slice::from_ref(&source.id),true)?;}
            Ok(json!(store.source(&source.id)?))
        })(),
        "store_web_meta_extract" => (|| {
            serde_json::to_value(key_store::web_meta::extract(&field::<String>(args,"html")?, &field::<String>(args,"url")?)?).map_err(|e| e.to_string())
        })(),
        "store_media_get" => (|| {
            let id: String = field(args,"id")?;
            Ok(json!({"source":store.source(&id)?.ok_or("Source not found")?, "media":store.media(&id)?, "annotations":store.annotations(&id)?}))
        })(),
        "store_media_save" => (|| { store.save_media(&field::<String>(args,"id")?, &field(args,"media")?)?; Ok(json!({"saved":true})) })(),
        "store_media_annotations" => (|| {
            store.apply_media_annotations(&field::<String>(args,"id")?, &field::<Vec<key_store::media::MediaAnnotation>>(args,"upserts")?, &field::<Vec<String>>(args,"deleted")?)?;
            Ok(json!({"saved":true}))
        })(),
        "store_media_captions_parse" => (|| { Ok(json!(key_store::media::captions::parse(&field::<String>(args,"text")?)?)) })(),
        "store_media_link" => (|| { let anchor: key_store::media::anchors::Anchor = field(args,"anchor")?; Ok(json!(anchor.source_link(&field::<String>(args,"id")?)?)) })(),
        _ => return None,
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn imports_media_through_dispatch() {
        let dir=tempfile::tempdir().unwrap();let store=Store::open(dir.path().join("store")).unwrap();
        let path=dir.path().join("image.dat");std::fs::write(&path,b"\x89PNG\r\n\x1a\nfixture").unwrap();
        let collection=store.create_collection("Media",None,None).unwrap();
        let source=dispatch(&store,"store_media_import_file",&json!({"path":path,"collectionId":collection.id})).unwrap().unwrap();
        assert_eq!(source["kind"],"image");assert_eq!(source["collections"][0],collection.id);
        let video=dispatch(&store,"store_source_import_url",&json!({"url":"https://youtu.be/abcdefghijk"})).unwrap().unwrap();assert_eq!(video["kind"],"video");
        let web=dispatch(&store,"store_source_import_url",&json!({"url":"https://example.org/article"})).unwrap().unwrap();assert_eq!(web["kind"],"web");
    }
    #[test]
    fn extraction_and_media_dispatch() {
        let dir = tempfile::tempdir().unwrap(); let store = Store::open(dir.path()).unwrap();
        assert!(dispatch(&store,"unknown",&json!({})).is_none());
        assert!(dispatch(&store,"store_web_meta_extract",&json!({"url":"https://e.org"})).unwrap().is_err());
        let e = dispatch(&store,"store_web_meta_extract", &json!({"url":"https://e.org", "html":"<meta name=citation_title content=Article><meta name=citation_doi content=10.1234/x>"})).unwrap().unwrap();
        assert_eq!(e["candidate"]["title"], "Article"); assert_eq!(e["identifiers"]["doi"], "10.1234/x");
        let id = store.insert_source(serde_json::from_value(json!({"kind":"video","title":"Video"})).unwrap()).unwrap().id;
        let cues = dispatch(&store,"store_media_captions_parse",&json!({"text":"00:01.000 --> 00:02.000\nSpeech"})).unwrap().unwrap();
        dispatch(&store,"store_media_save",&json!({"id":id,"media":{"duration":10,"captions":cues}})).unwrap().unwrap();
        let state = dispatch(&store,"store_media_get",&json!({"id":id})).unwrap().unwrap();
        assert_eq!(state["media"]["captions"][0]["text"], "Speech");
        let link = dispatch(&store,"store_media_link",&json!({"id":id,"anchor":{"kind":"time","start":1}})).unwrap().unwrap();
        assert_eq!(link, format!("key://source/{id}#t=1"));
        assert!(dispatch(&store,"store_media_annotations",&json!({"id":id,"upserts":[{}],"deleted":[]})).unwrap().is_err());
        // The host's real dispatch calls this module before legacy store commands.
        let routing = include_str!("library_store.rs");
        assert!(routing.contains("super::media_commands::dispatch(&self.store, command, args)"));
    }
}
