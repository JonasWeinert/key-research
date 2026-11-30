//! Citations: rendering in a style, attributions, public citation links, CSL items, styles,
//! note checks and where a source is cited. key-cite and the host keep styles, locales, link
//! construction and checks. Public links name the workspace they come from, so those actions
//! hand their explicit workspace on to the handler, which reads it from its arguments.
use crate::desktop::{Definition, input};
use crate::files::def;
use serde_json::{Value, json};

input!(Render, render_input, "store_cite_render", { style: Option<String>, locale: Option<String>, citations: Option<Vec<Value>>, ids: Option<Vec<String>>, bibliography: Option<bool>, sources: Option<Vec<Value>>, csl_items: Option<Vec<Value>>, links: Option<bool>, });
input!(Attribution, attribution, "store_cite_attribution", { id: String, page: Option<String>, label: Option<String>, style: Option<String>, locale: Option<String>, });
input!(Resolve, resolve_input, "store_cite_resolve", { url: String, });
input!(Links, links_input, "store_cite_links", { citations: Vec<Value>, csl_items: Option<Vec<Value>>, });
input!(Items, items, "store_cite_items", { ids: Vec<String>, });
input!(Styles, styles, "store_cite_styles", {});
input!(Install, install, "store_cite_style_install", { xml: Option<String>, url: Option<String>, });
input!(Remove, remove, "store_cite_style_remove", { id: String, });
input!(Check, check, "store_cite_check", { style: Option<String>, locale: Option<String>, citations: Option<Vec<Value>>, bibliography_ids: Option<Vec<String>>, });
input!(CitedIn, cited_in, "store_cited_in", { id: String, });

/// The handler builds public links for the workspace named in its own arguments.
fn with_workspace(mut call: crate::PreparedCall) -> crate::PreparedCall {
    call.args["workspaceId"] = json!(call.workspace_id);
    call
}
pub fn render(params: Value) -> Result<crate::PreparedCall, String> {
    let mut call = render_input(params)?;
    let links = call.args.as_object_mut().unwrap().remove("links");
    Ok(if links == Some(json!(true)) {
        with_workspace(call)
    } else {
        call
    })
}
pub fn resolve(params: Value) -> Result<crate::PreparedCall, String> {
    resolve_input(params).map(with_workspace)
}
pub fn links(params: Value) -> Result<crate::PreparedCall, String> {
    links_input(params).map(with_workspace)
}

pub(crate) fn definitions() -> Vec<Definition> {
    let s = json!({"type":"string"});
    let opt_s = json!({"type":["string","null"]});
    let object = json!({"type":"object"});
    let opt_objects = json!({"type":["array","null"],"items":object});
    let opt_ids = json!({"type":["array","null"],"items":s});
    let formatted = json!({"type":"object","properties":{"text":s,"html":s,"rtf":s}});
    vec![
        def(
            "library.cite.render",
            "Render citations",
            "Render citations (each a list of items with locators and options) and a bibliography in a style and locale (default the workspace's, then the app's, then APA). ids alone renders their bibliography; sources and cslItems add works outside the library. links adds each citation's public link (hrefs) for this workspace.",
            false,
            json!({"style":opt_s,"locale":opt_s,"citations":opt_objects,"ids":opt_ids,"bibliography":{"type":["boolean","null"]},"sources":opt_objects,"cslItems":opt_objects,"links":{"type":["boolean","null"]}}),
            &[],
            object.clone(),
            "store_cite_render",
            render,
        ),
        def(
            "library.cite.attribution",
            "Attribute a quotation",
            "Where a quotation from an explicit source is from in the chosen style: the source and an optional page (1-based text) or label.",
            false,
            json!({"id":s,"page":opt_s,"label":opt_s,"style":opt_s,"locale":opt_s}),
            &["id"],
            formatted,
            "store_cite_attribution",
            attribution,
        ),
        def(
            "library.cite.resolve",
            "Resolve a citation link",
            "What an explicit public citation link (key://cite/… or its web address) points at from this workspace: the source here, or the work to offer adding, with its anchor.",
            false,
            json!({"url":s}),
            &["url"],
            object.clone(),
            "store_cite_resolve",
            resolve,
        ),
        def(
            "library.cite.links",
            "Public citation links",
            "The public link of each citation (a list of items) from this workspace; cslItems describe works the library lacks.",
            false,
            json!({"citations":{"type":"array","items":object},"cslItems":opt_objects}),
            &["citations"],
            json!({"type":"array","items":s}),
            "store_cite_links",
            links,
        ),
        def(
            "library.cite.items",
            "CSL items",
            "Explicit sources as CSL-JSON items.",
            false,
            json!({"ids":{"type":"array","items":s}}),
            &["ids"],
            json!({"type":"array","items":object}),
            "store_cite_items",
            items,
        ),
        def(
            "library.cite.styles",
            "List citation styles",
            "The installed citation styles and locales, the styles folder, the style and locale in use and the shipped data's state.",
            false,
            json!({}),
            &[],
            object.clone(),
            "store_cite_styles",
            styles,
        ),
        def(
            "library.cite.installStyle",
            "Install a citation style",
            "Install a citation style from its CSL file contents (xml) or a style id or styles-repository address (url, fetched); a dependent style's parent comes along.",
            true,
            json!({"xml":opt_s,"url":opt_s}),
            &[],
            object.clone(),
            "store_cite_style_install",
            install,
        ),
        def(
            "library.cite.removeStyle",
            "Remove a citation style",
            "Remove an explicit installed citation style.",
            true,
            json!({"id":s}),
            &["id"],
            json!({"type":"object","properties":{"removed":{"type":"boolean"}}}),
            "store_cite_style_remove",
            remove,
        ),
        def(
            "library.cite.check",
            "Check citations",
            "Check a note's or document's citations (and its reference list, bibliographyIds) in the chosen style: missing details, missing sources and other issues.",
            false,
            json!({"style":opt_s,"locale":opt_s,"citations":opt_objects,"bibliographyIds":opt_ids}),
            &[],
            object.clone(),
            "store_cite_check",
            check,
        ),
        def(
            "library.cite.citedIn",
            "Where a source is cited",
            "The notes and canvases that cite, quote or mention an explicit source, and how often.",
            false,
            json!({"id":s}),
            &["id"],
            object,
            "store_cited_in",
            cited_in,
        ),
    ]
}
