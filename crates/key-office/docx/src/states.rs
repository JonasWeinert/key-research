//! Command states: `enabled` from each spec's `enabled` (through `Session::why_disabled`, which
//! adds Restrict Editing), `checked` and `value` derived from the same state the egui ribbon
//! reads (`format::state`, the paragraph at the selection, the view and the document settings).

use std::collections::BTreeMap;

use serde_json::{Value, json};
use wordcraft_engine::Session;

use crate::protocol::CommandState;

/// Every engine command's state now.
pub fn all(s: &mut Session) -> BTreeMap<String, CommandState> {
    let registry = s.registry.clone();
    let mut out: BTreeMap<String, CommandState> = registry
        .all()
        .iter()
        .map(|spec| {
            let reason = s.why_disabled(spec.id);
            (spec.id.to_string(), CommandState { enabled: reason.is_none(), reason: reason.map(str::to_string), checked: None, value: None })
        })
        .collect();
    for (id, checked, value) in derived(s) {
        if let Some(st) = out.get_mut(id) {
            st.checked = checked;
            st.value = value;
        }
    }
    out
}

/// States for these ids (unknown ids come back disabled).
pub fn some(s: &mut Session, ids: &[String]) -> BTreeMap<String, CommandState> {
    let derived = derived(s);
    ids.iter()
        .map(|id| {
            let mut st = match s.registry.get(id) {
                Some(_) => {
                    let reason = s.why_disabled(id);
                    CommandState { enabled: reason.is_none(), reason: reason.map(str::to_string), ..Default::default() }
                }
                None => CommandState { enabled: id.starts_with("ui.") || crate::host::HOST_COMMANDS.contains(&id.as_str()), ..Default::default() },
            };
            if let Some((_, checked, value)) = derived.iter().find(|(k, _, _)| *k == id) {
                st.checked = *checked;
                st.value = value.clone();
            }
            (id.clone(), st)
        })
        .collect()
}

type Derived = (&'static str, Option<bool>, Option<Value>);

fn derived(s: &Session) -> Vec<Derived> {
    let st = wordcraft_engine::cmd::format::state(s);
    let flag = |k: &str| Some(st.get(k).and_then(Value::as_bool).unwrap_or(false));
    let rp = wordcraft_engine::cmd::para::selection_para(s);
    let lists = wordcraft_engine::cmd::para::list_buttons(&s.doc, rp.numbering);
    use wordcraft_doc::props::Align;
    let align = rp.align.visual(rp.bidi);
    let v = &s.view;
    let mode = |m: wordcraft_layout::ViewMode| Some(!v.read_mode && v.mode == m);
    let settings = &s.doc.settings;
    let mut d: Vec<Derived> = vec![
        ("format.bold", flag("bold"), None),
        ("format.italic", flag("italic"), None),
        ("format.underline", flag("underline"), None),
        ("format.strikethrough", flag("strike"), None),
        ("format.subscript", flag("subscript"), None),
        ("format.superscript", flag("superscript"), None),
        ("format.border", flag("border"), None),
        ("format.smallCaps", flag("smallCaps"), None),
        ("format.allCaps", flag("caps"), None),
        ("format.hidden", flag("hidden"), None),
        ("format.font", None, st.get("font").cloned()),
        ("format.size", None, st.get("size").cloned()),
        ("format.color", None, st.get("color").cloned()),
        ("format.highlight", None, st.get("highlight").cloned()),
        ("para.style", None, st.get("styleName").cloned()),
        ("para.alignLeft", Some(align == Align::Left), None),
        ("para.alignCenter", Some(align == Align::Center), None),
        ("para.alignRight", Some(align == Align::Right), None),
        ("para.justify", Some(align == Align::Justify), None),
        ("para.distribute", Some(align == Align::Distribute), None),
        ("para.ltr", Some(!rp.bidi), None),
        ("para.rtl", Some(rp.bidi), None),
        ("para.bullets", Some(lists.bullets), None),
        ("para.numbering", Some(lists.numbering), None),
        ("para.multilevel", Some(lists.multilevel), None),
        ("para.keepNext", Some(rp.keep_next), None),
        ("para.keepLines", Some(rp.keep_lines), None),
        ("para.pageBreakBefore", Some(rp.page_break_before), None),
        ("para.widowControl", Some(rp.widow_control), None),
        ("para.lineSpacing", None, serde_json::to_value(rp.line_spacing).ok()),
        ("view.marks", Some(v.marks), None),
        ("view.ruler", Some(v.ruler), None),
        ("view.gridlines", Some(v.gridlines), None),
        ("table.viewGridlines", Some(v.table_gridlines), None),
        ("view.navigationPane", Some(v.nav_pane), None),
        ("view.printLayout", mode(wordcraft_layout::ViewMode::Print), None),
        ("view.webLayout", mode(wordcraft_layout::ViewMode::Web), None),
        ("view.draft", mode(wordcraft_layout::ViewMode::Draft), None),
        ("view.outline", mode(wordcraft_layout::ViewMode::Outline), None),
        ("view.readMode", Some(v.read_mode), None),
        ("view.focus", Some(v.focus_mode), None),
        ("view.fullScreenView", Some(v.full_screen_view), None),
        ("view.fullScreen", Some(v.full_screen), None),
        ("view.hideWhiteSpace", Some(v.hide_white_space), None),
        ("view.darkMode", Some(v.dark_mode), None),
        ("view.stylesPane", Some(v.styles_pane), None),
        ("view.commentsPane", Some(v.comments_pane), None),
        ("view.accessibilityPane", Some(v.accessibility_pane), None),
        ("view.altTextPane", Some(v.alt_text_pane), None),
        ("view.formatShapePane", Some(v.format_shape_pane), None),
        ("view.onePage", Some(v.fit == "onePage"), None),
        ("view.multiplePages", Some(v.fit == "multiplePages" || v.multi_page), None),
        ("view.pageWidth", Some(v.fit == "pageWidth"), None),
        ("view.zoom", None, Some(json!({"zoom": v.zoom, "percent": (v.zoom * 100.0).round(), "fit": v.fit}))),
        ("view.fieldCodes", Some(v.field_codes), None),
        ("review.trackChanges", Some(settings.track_changes), None),
        ("review.markup", Some(v.show_markup), Some(json!(if v.show_markup { "all" } else { "none" }))),
        ("review.proofing", Some(v.proofing), None),
        ("edit.formatPainter", Some(s.painter.is_some()), None),
        ("references.citationStyle", None, Some(json!(s.bib_style))),
    ];
    // Section page setup at the caret.
    if let Some(sect) = section_at(s) {
        d.push(("layout.orientation", None, Some(json!(if sect.page_w > sect.page_h { "landscape" } else { "portrait" }))));
        d.push(("layout.size", None, Some(json!({"width": sect.page_w, "height": sect.page_h}))));
        d.push((
            "layout.margins",
            None,
            Some(json!({"top": sect.margin_top, "bottom": sect.margin_bottom, "left": sect.margin_left, "right": sect.margin_right})),
        ));
        d.push(("layout.columns", None, Some(json!(sect.columns.count.max(1)))));
    }
    d
}

/// The section the caret is in.
pub fn section_at(s: &Session) -> Option<wordcraft_doc::SectionProps> {
    let block = s.sel.focus.path.0.first().copied().unwrap_or(0) as usize;
    let sections = s.doc.sections();
    Some(sections.iter().find(|(end, _)| *end >= block).map_or_else(|| s.doc.last_section.clone(), |(_, p)| (*p).clone()))
}
