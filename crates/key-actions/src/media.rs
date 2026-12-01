//! Web and media address imports and web clips. Each action names its workspace explicitly.
//! The media sources' own actions (`library.media.*`: their state, captions, transcripts,
//! anchors and annotations) are org.key.media's, in its manifest.
use crate::desktop::{Definition, input};
use crate::files::def;
use serde_json::{Value, json};

input!(AttachFullText, attach_full_text, "store_full_text_capture", { id: String, kind: String, url: String, path: Option<String>, html_path: Option<String>, reason: Option<String>, });
input!(ImportUrl, import_url, "store_source_import_url", { url: String, title: Option<String>, collection_id: Option<String>, });
input!(ClipImport, clip_import, "store_web_clip_import", { url: String, html: Option<String>, html_path: Option<String>, });
input!(MetaExtract, meta_extract, "store_web_meta_extract", { url: String, html: Option<String>, html_path: Option<String>, });
input!(ClipPreview, clip_preview, "web_clip_preview", { url: String, html_path: Option<String>, kind: Option<String>, title: Option<String>, enrich: Option<bool>, site_icon: Option<bool>, icons: Option<Vec<Value>>, });
input!(ClipSave, clip_save, "web_clip_save", { url: String, html_path: Option<String>, kind: Option<String>, title: Option<String>, enrich: Option<bool>, site_icon: Option<bool>, icons: Option<Vec<Value>>, draft: Value, });
input!(MetaApply, meta_apply, "store_web_meta_apply", { id: String, url: String, html: Option<String>, html_path: Option<String>, fresh: Option<bool>, });

pub(crate) fn definitions() -> Vec<Definition> {
    let s = json!({"type":"string"});
    let opt_s = json!({"type":["string","null"]});
    let object = json!({"type":"object"});
    let html = |extra: Value| {
        let mut props = json!({"url":s,"html":opt_s,"htmlPath":opt_s});
        for (k, v) in extra.as_object().unwrap() {
            props[k] = v.clone();
        }
        props
    };
    let clip = |extra: Value| {
        let icon = json!({"type":"object","properties":{"url":s,"rel":{"enum":["icon","apple-touch-icon","mask-icon","manifest","browser"]},"sizes":s,"type":s},"required":["url","rel"]});
        let mut props = json!({"url":s,"htmlPath":opt_s,"kind":{"enum":["page","selection","pdf","image","video","link",null]},"title":opt_s,"enrich":{"type":["boolean","null"]},"siteIcon":{"type":["boolean","null"]},"icons":{"type":["array","null"],"items":icon,"maxItems":32}});
        for (k, v) in extra.as_object().unwrap() {
            props[k] = v.clone();
        }
        props
    };
    vec![
        def("library.source.importUrl", "Add a web or media address", "Add an explicit web page, image or video address (YouTube and Vimeo included) as a source, with an optional title, into an optional collection. Fetches it.", true, json!({"url":s,"title":opt_s,"collectionId":opt_s}), &["url"], object.clone(), "store_source_import_url", import_url),
        def("library.web.clipImport", "Add a clipped web page", "Add a web page as a source from its HTML (html, or a file at htmlPath; at most 8 MiB).", true, html(json!({})), &["url"], object.clone(), "store_web_clip_import", clip_import),
        def("library.web.preview", "Preview a page before saving", "Read what saving a captured page (its HTML in a file at htmlPath for a page or selection; nothing for a link, image or video) would make: the citation details, the registry match for its identifiers unless enrich is false, the library sources it matches and its site icon. Nothing is stored.", false, clip(json!({})), &["url"], object.clone(), "web_clip_preview", clip_preview),
        def("library.web.save", "Save a page with edits", "Save a captured page (as library.web.preview reads it) as a source with the reviewed draft: metadata edits, authors, tags, a note, a collection, the source it updates and whether its PDF is fetched. Its site icon follows in the background.", true, clip(json!({"draft":object})), &["url", "draft"], object.clone(), "web_clip_save", clip_save),
        def("library.web.attachFullText", "Attach a captured full text", "Keep what the browser captured as an explicit source's full text: a PDF (a file at path) or, when no PDF came, the page (its HTML in a file at htmlPath, else the page kept when the source was saved): its article when the page has the whole article, else the whole page. Records which kind it is, where it came from and why no PDF (reason).", true, json!({"id":s,"kind":{"enum":["pdf","page"]},"url":s,"path":opt_s,"htmlPath":opt_s,"reason":opt_s}), &["id", "kind", "url"], object.clone(), "store_full_text_capture", attach_full_text),
        def("library.web.metadata", "Read a page's metadata", "Read the citation details a web page's HTML (html, or a file at htmlPath) holds. Nothing is stored.", false, html(json!({})), &["url"], object.clone(), "store_web_meta_extract", meta_extract),
        def("library.web.applyMetadata", "Apply a page's metadata", "Take the citation details a web page's HTML holds into an explicit source: reconciled with what it has, or as its fresh details when fresh.", true, html(json!({"id":s,"fresh":{"type":["boolean","null"]}})), &["id", "url"], object, "store_web_meta_apply", meta_apply),
    ]
}
