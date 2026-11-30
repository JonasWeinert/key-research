//! Image and video sources, their captions, anchors and annotations, and URL/web imports.
//! Each action names its workspace and source explicitly; key-store keeps media state,
//! captions parsing, anchors and imports. A note's pasted image (binary) stays a host command.
use crate::desktop::{Definition, input};
use crate::files::def;
use serde_json::{Value, json};

input!(Get, get, "store_media_get", { id: String, });
input!(SaveState, save_state, "store_media_save", { id: String, media: Value, });
input!(Annotations, annotations, "store_media_annotations", { id: String, upserts: Vec<Value>, deleted: Vec<String>, });
input!(Captions, captions, "store_media_captions_parse", { text: String, format: Option<String>, });
input!(AttachTranscript, attach_transcript, "store_media_transcript_attach", { id: String, text: String, format: String, provider: String, language: Option<String>, label: Option<String>, auto_generated: Option<bool>, url: Option<String>, via: Option<String>, });
input!(AttachFullText, attach_full_text, "store_full_text_capture", { id: String, kind: String, url: String, path: Option<String>, html_path: Option<String>, reason: Option<String>, });
input!(Anchor, anchor, "store_media_anchor_parse", { fragment: String, });
input!(Link, link, "store_media_link", { id: String, anchor: Value, });
input!(ImportFile, import_file, "store_media_import_file", { path: String, title: Option<String>, collection_id: Option<String>, });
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
    let formats = json!({"enum":["webvtt","srt","youtube-json3","youtube-srv3","youtube-xml","ted","segments",null]});
    let saved = json!({"type":"object","properties":{"saved":{"const":true}},"required":["saved"]});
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
        def(
            "library.media.get",
            "Read a media source",
            "Read an explicit image or video source with its media state (size, captions, playback) and annotations.",
            false,
            json!({"id":s}),
            &["id"],
            object.clone(),
            "store_media_get",
            get,
        ),
        def(
            "library.media.save",
            "Save a media source's state",
            "Replace an explicit media source's state (its size, captions and playback).",
            true,
            json!({"id":s,"media":object}),
            &["id", "media"],
            saved.clone(),
            "store_media_save",
            save_state,
        ),
        def(
            "library.media.annotations",
            "Change media annotations",
            "Add or change (upserts) and remove (deleted ids) annotations of an explicit media source: time spans of a video or regions of an image.",
            true,
            json!({"id":s,"upserts":{"type":"array","items":object},"deleted":{"type":"array","items":s}}),
            &["id", "upserts", "deleted"],
            saved,
            "store_media_annotations",
            annotations,
        ),
        def(
            "library.media.parseCaptions",
            "Read captions",
            "Read caption text as cues: WebVTT, SRT, YouTube timed text (json3, srv3, the older XML), TED transcript data or transcript segments, in format or as its first characters say. Nothing is stored.",
            false,
            json!({"text":s,"format":formats.clone()}),
            &["text"],
            json!({"type":"array"}),
            "store_media_captions_parse",
            captions,
        ),
        def(
            "library.media.attachTranscript",
            "Save a video's transcript",
            "Take caption text read from an explicit video source's page (in format) as its transcript, replacing the one it had, with the track's language, its label, whether the platform generated it, the provider, the page and how it was reached (a caption track or the page's transcript). Answers how many lines were kept.",
            true,
            json!({"id":s,"text":s,"format":{"enum":["webvtt","srt","youtube-json3","youtube-srv3","youtube-xml","ted","segments"]},"provider":{"enum":["youtube","vimeo","ted","html5"]},"language":opt_s,"label":opt_s,"autoGenerated":{"type":["boolean","null"]},"url":opt_s,"via":{"enum":["track","panel",null]}}),
            &["id", "text", "format", "provider"],
            json!({"type":"object","properties":{"cues":{"type":"integer"},"transcript":object},"required":["cues"]}),
            "store_media_transcript_attach",
            attach_transcript,
        ),
        def(
            "library.media.parseAnchor",
            "Read a media anchor",
            "Read a link fragment (#t=… or #xywh=…) as a time or region anchor.",
            false,
            json!({"fragment":s}),
            &["fragment"],
            object.clone(),
            "store_media_anchor_parse",
            anchor,
        ),
        def(
            "library.media.link",
            "Link to a media anchor",
            "The key:// link to an explicit anchor (a time or region) of an explicit media source.",
            false,
            json!({"id":s,"anchor":object}),
            &["id", "anchor"],
            s.clone(),
            "store_media_link",
            link,
        ),
        def(
            "library.media.importFile",
            "Add a media file",
            "Add an explicit local image or video file as a source, with an optional title, into an optional collection.",
            true,
            json!({"path":s,"title":opt_s,"collectionId":opt_s}),
            &["path"],
            object.clone(),
            "store_media_import_file",
            import_file,
        ),
        def(
            "library.source.importUrl",
            "Add a web or media address",
            "Add an explicit web page, image or video address (YouTube and Vimeo included) as a source, with an optional title, into an optional collection. Fetches it.",
            true,
            json!({"url":s,"title":opt_s,"collectionId":opt_s}),
            &["url"],
            object.clone(),
            "store_source_import_url",
            import_url,
        ),
        def(
            "library.web.clipImport",
            "Add a clipped web page",
            "Add a web page as a source from its HTML (html, or a file at htmlPath; at most 8 MiB).",
            true,
            html(json!({})),
            &["url"],
            object.clone(),
            "store_web_clip_import",
            clip_import,
        ),
        def(
            "library.web.preview",
            "Preview a page before saving",
            "Read what saving a captured page (its HTML in a file at htmlPath for a page or selection; nothing for a link, image or video) would make: the citation details, the registry match for its identifiers unless enrich is false, the library sources it matches and its site icon. Nothing is stored.",
            false,
            clip(json!({})),
            &["url"],
            object.clone(),
            "web_clip_preview",
            clip_preview,
        ),
        def(
            "library.web.save",
            "Save a page with edits",
            "Save a captured page (as library.web.preview reads it) as a source with the reviewed draft: metadata edits, authors, tags, a note, a collection, the source it updates and whether its PDF is fetched. Its site icon follows in the background.",
            true,
            clip(json!({"draft":object})),
            &["url", "draft"],
            object.clone(),
            "web_clip_save",
            clip_save,
        ),
        def(
            "library.web.attachFullText",
            "Attach a captured full text",
            "Keep what the browser captured as an explicit source's full text: a PDF (a file at path) or, when no PDF came, the page (its HTML in a file at htmlPath, else the page kept when the source was saved): its article when the page has the whole article, else the whole page. Records which kind it is, where it came from and why no PDF (reason).",
            true,
            json!({"id":s,"kind":{"enum":["pdf","page"]},"url":s,"path":opt_s,"htmlPath":opt_s,"reason":opt_s}),
            &["id", "kind", "url"],
            object.clone(),
            "store_full_text_capture",
            attach_full_text,
        ),
        def(
            "library.web.metadata",
            "Read a page's metadata",
            "Read the citation details a web page's HTML (html, or a file at htmlPath) holds. Nothing is stored.",
            false,
            html(json!({})),
            &["url"],
            object.clone(),
            "store_web_meta_extract",
            meta_extract,
        ),
        def(
            "library.web.applyMetadata",
            "Apply a page's metadata",
            "Take the citation details a web page's HTML holds into an explicit source: reconciled with what it has, or as its fresh details when fresh.",
            true,
            html(json!({"id":s,"fresh":{"type":["boolean","null"]}})),
            &["id", "url"],
            object,
            "store_web_meta_apply",
            meta_apply,
        ),
    ]
}
