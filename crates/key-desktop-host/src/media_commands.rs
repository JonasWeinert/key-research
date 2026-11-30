//! Media command boundary, independent of a PDF service, windows or an indexer.
use key_store::{Store, Result};
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
fn field<T: DeserializeOwned>(args: &Value, key: &str) -> Result<T> {
    serde_json::from_value(args.get(key).cloned().unwrap_or(Value::Null)).map_err(|e| format!("Invalid {key}: {e}"))
}
pub fn dispatch(store: &Store, command: &str, args: &Value) -> Option<Result<Value>> {
    Some(match command {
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
