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
    for (id, st) in out.iter_mut() {
        overridden(id, st);
    }
    out
}

/// What the host changes in an engine command's state: commands Key doesn't offer.
fn overridden(id: &str, st: &mut CommandState) {
    if id == "view.newWindow" {
        st.enabled = false;
        st.reason = Some(crate::doc::NEW_WINDOW_DECLINED.into());
    }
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
            overridden(id, &mut st);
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
        ("format.underline", flag("underline"), st.get("underlineStyle").cloned()),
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
    d.push(("design.theme", None, Some(json!(settings.theme_name))));
    d.push(("layout.hyphenation", Some(settings.auto_hyphenation), None));
    d.push(("view.paperColor", None, serde_json::to_value(s.prefs.paper_color).ok()));
    d.push(("equation.inputFormat", None, Some(json!(if s.math_latex { "latex" } else { "linear" }))));
    d.push(("mailings.goToRecord", None, Some(json!(s.merge.record))));
    d.push(("mailings.insertField", None, Some(json!(s.merge.headers))));
    if let Some((_, o)) = wordcraft_engine::cmd::objects::object_selection(s)
        && let Some((_, _, f)) = o.frame()
    {
        d.push(("arrange.wrap", None, serde_json::to_value(f.wrap).ok()));
    }
    // The table at the caret.
    let path = &s.sel.focus.path.0;
    if path.len() >= 4
        && let Some(t) = s.doc.table(s.sel.focus.story, &wordcraft_doc::Path(path[..path.len() - 3].to_vec()))
    {
        d.push(("table.look", None, serde_json::to_value(t.props.look).ok()));
        d.push(("table.style", None, Some(json!(t.props.style))));
        let (r, c) = (path[path.len() - 3] as usize, path[path.len() - 2] as usize);
        if let Some(cell) = t.rows.get(r).and_then(|row| row.cells.get(c)) {
            let v = match cell.props.valign.unwrap_or_default() {
                wordcraft_doc::props::VAlign::Top => "top",
                wordcraft_doc::props::VAlign::Center => "center",
                wordcraft_doc::props::VAlign::Bottom => "bottom",
            };
            let h = match align {
                Align::Center => "Center",
                Align::Right => "Right",
                _ => "Left",
            };
            d.push(("table.cellAlign", None, Some(json!(format!("{v}{h}")))));
        }
    }
    // Section page setup at the caret.
    if let Some(sect) = section_at(s) {
        let (w, h) = (sect.page_w.min(sect.page_h), sect.page_w.max(sect.page_h));
        let near = |a: f32, b: f32| (a - b).abs() < 2.0;
        let size = [
            ("Letter", 612.0, 792.0),
            ("Legal", 612.0, 1008.0),
            ("A4", 595.3, 841.9),
            ("A5", 419.5, 595.3),
            ("A3", 841.9, 1190.6),
            ("B5", 498.9, 708.7),
            ("Executive", 522.0, 756.0),
            ("Tabloid", 792.0, 1224.0),
        ]
        .iter()
        .find(|(_, a, b)| near(w, *a) && near(h, *b))
        .map(|(n, _, _)| *n);
        let m = (sect.margin_top, sect.margin_bottom, sect.margin_left, sect.margin_right);
        let preset = [
            ("normal", (72.0, 72.0, 72.0, 72.0)),
            ("narrow", (36.0, 36.0, 36.0, 36.0)),
            ("moderate", (72.0, 72.0, 54.0, 54.0)),
            ("wide", (72.0, 72.0, 144.0, 144.0)),
        ]
        .iter()
        .find(|(_, p)| near(m.0, p.0) && near(m.1, p.1) && near(m.2, p.2) && near(m.3, p.3))
        .map(|(n, _)| *n);
        d.push(("layout.orientation", None, Some(json!(if sect.page_w > sect.page_h { "landscape" } else { "portrait" }))));
        d.push(("layout.size", None, Some(json!({"name": size, "width": sect.page_w, "height": sect.page_h}))));
        d.push((
            "layout.margins",
            None,
            Some(
                json!({"preset": preset, "top": sect.margin_top, "bottom": sect.margin_bottom, "left": sect.margin_left, "right": sect.margin_right}),
            ),
        ));
        let cols = &sect.columns;
        let preset = match (cols.count.max(1), cols.widths.as_slice()) {
            (2, [a, b, ..]) if a.0 < b.0 - 1.0 => "left",
            (2, [a, b, ..]) if a.0 > b.0 + 1.0 => "right",
            (1, _) => "one",
            (2, _) => "two",
            (3, _) => "three",
            _ => "more",
        };
        d.push(("layout.columns", None, Some(json!({"count": cols.count.max(1), "preset": preset}))));
        d.push(("layout.lineNumbers", Some(sect.line_numbers.is_some()), serde_json::to_value(&sect.line_numbers).ok()));
    }
    d
}

/// The section the caret is in.
pub fn section_at(s: &Session) -> Option<wordcraft_doc::SectionProps> {
    let block = s.sel.focus.path.0.first().copied().unwrap_or(0) as usize;
    let sections = s.doc.sections();
    Some(sections.iter().find(|(end, _)| *end >= block).map_or_else(|| s.doc.last_section.clone(), |(_, p)| (*p).clone()))
}
