//! The PRISMA 2020 flow diagram (Page et al. 2021, BMJ 372:n71) from the review's counts: as
//! SVG (and PNG from it), as TikZ with the packages it needs, or as a LaTeX figure.
use super::latex_escape as tex;
use super::svg::{Anchor, INK, Svg, wrap};
use crate::prisma::Prisma;
use serde::{Deserialize, Serialize};

pub const CITATION_TOKEN: &str = "[@page2021prisma]";
pub const CITATION: &str = "Page MJ, McKenzie JE, Bossuyt PM, Boutron I, Hoffmann TC, Mulrow CD, et al. The PRISMA 2020 statement: an updated guideline for reporting systematic reviews. BMJ. 2021;372:n71. doi:10.1136/bmj.n71";

/// One box of the diagram: its column (0 main, 1 side), row and lines (bold first line).
#[derive(Clone, Debug, PartialEq)]
pub struct FlowBox {
    pub id: &'static str,
    pub column: usize,
    pub row: usize,
    pub lines: Vec<String>,
}

fn count(label: &str, n: usize) -> String {
    format!("{label} (n = {n})")
}

/// The boxes and arrows of the diagram. Arrows: (from, to).
pub fn flow(p: &Prisma) -> (Vec<FlowBox>, Vec<(&'static str, &'static str)>) {
    let mut identified = vec!["Records identified from:".to_string()];
    for s in &p.databases {
        identified.push(count(&format!("  {}", s.label), s.count));
    }
    if p.databases.len() != 1 {
        identified.push(count("Total", p.identified));
    }
    let mut boxes = vec![
        FlowBox { id: "identified", column: 0, row: 0, lines: identified },
        FlowBox { id: "removed", column: 1, row: 0, lines: vec!["Records removed before screening:".into(), count("  Duplicate records", p.duplicates)] },
        FlowBox { id: "screened", column: 0, row: 1, lines: vec![count("Records screened", p.screened)] },
        FlowBox { id: "excludedScreening", column: 1, row: 1, lines: vec![count("Records excluded", p.excluded_screening)] },
        FlowBox { id: "sought", column: 0, row: 2, lines: vec![count("Reports sought for retrieval", p.sought)] },
        FlowBox { id: "notRetrieved", column: 1, row: 2, lines: vec![count("Reports not retrieved", p.not_retrieved)] },
        FlowBox { id: "assessed", column: 0, row: 3, lines: vec![count("Reports assessed for eligibility", p.assessed)] },
    ];
    let mut excluded = vec!["Reports excluded:".to_string()];
    excluded.extend(p.excluded_reasons.iter().map(|(reason, n)| count(&format!("  {reason}"), *n)));
    if p.excluded_reasons.is_empty() {
        excluded.push(count("  Total", p.excluded_fulltext));
    }
    boxes.push(FlowBox { id: "excludedFulltext", column: 1, row: 3, lines: excluded });
    boxes.push(FlowBox { id: "included", column: 0, row: 4, lines: vec![count("Studies included in review", p.included)] });
    let mut arrows = vec![("identified", "removed"), ("identified", "screened"), ("screened", "excludedScreening"), ("screened", "sought"), ("sought", "notRetrieved"), ("sought", "assessed"), ("assessed", "excludedFulltext"), ("assessed", "included")];
    // The template's separate column: records via other methods (websites, organisations,
    // citation searching …) go to retrieval and assessment of their own, then join the included.
    if !p.other.is_empty() {
        let o = &p.other_flow;
        let mut other = vec!["Records identified from:".to_string()];
        other.extend(p.other.iter().map(|s| count(&format!("  {}", s.label), s.count)));
        boxes.push(FlowBox { id: "other", column: 2, row: 0, lines: other });
        boxes.push(FlowBox { id: "otherSought", column: 2, row: 2, lines: vec![count("Reports sought for retrieval", o.sought)] });
        boxes.push(FlowBox { id: "otherNotRetrieved", column: 3, row: 2, lines: vec![count("Reports not retrieved", o.not_retrieved)] });
        boxes.push(FlowBox { id: "otherAssessed", column: 2, row: 3, lines: vec![count("Reports assessed for eligibility", o.assessed)] });
        let mut excluded = vec!["Reports excluded:".to_string()];
        excluded.extend(o.excluded_reasons.iter().map(|(reason, n)| count(&format!("  {reason}"), *n)));
        if o.excluded_reasons.is_empty() {
            excluded.push(count("  Total", o.excluded_fulltext));
        }
        boxes.push(FlowBox { id: "otherExcluded", column: 3, row: 3, lines: excluded });
        arrows.extend([("other", "otherSought"), ("otherSought", "otherNotRetrieved"), ("otherSought", "otherAssessed"), ("otherAssessed", "otherExcluded"), ("otherAssessed", "included")]);
    }
    (boxes, arrows)
}

const COL_W: f64 = 250.0;
const GAP: f64 = 40.0;
const LEFT: f64 = 44.0;
const SIZE: f64 = 11.0;

fn box_lines(b: &FlowBox) -> Vec<(String, bool)> {
    b.lines.iter().enumerate().flat_map(|(i, l)| {
        let indent = l.starts_with("  ");
        wrap(l.trim(), SIZE, COL_W - 24.0).into_iter().map(move |w| (if indent { format!("  {w}") } else { w }, i == 0 && b.lines.len() > 1))
    }).collect()
}

pub fn svg(p: &Prisma) -> Svg {
    let (boxes, arrows) = flow(p);
    let columns = boxes.iter().map(|b| b.column).max().unwrap_or(1) + 1;
    let rows = 5;
    // Single-row phases are at least as tall as their rotated label.
    let least = |r: usize| match r {
        0 => super::svg::text_width("Identification", 11.0) + 20.0,
        4 => super::svg::text_width("Included", 11.0) + 20.0,
        _ => 36.0,
    };
    let heights: Vec<f64> = (0..rows).map(|r| boxes.iter().filter(|b| b.row == r).map(|b| box_lines(b).len() as f64 * SIZE * 1.25 + 18.0).fold(least(r), f64::max)).collect();
    let row_gap = 30.0;
    let top = 36.0;
    let mut ys = Vec::new();
    let mut y = top;
    for h in &heights {
        ys.push(y);
        y += h + row_gap;
    }
    let width = LEFT + columns as f64 * (COL_W + GAP);
    let height = y - row_gap + 16.0;
    let mut svg = Svg::new(width, height, "PRISMA 2020 flow diagram");
    let col_x = |c: usize| LEFT + 8.0 + c as f64 * (COL_W + GAP);
    svg.text(LEFT + 8.0, 22.0, "Identification of studies via databases and registers", 12.0, Anchor::Start, INK, true);
    if columns > 2 {
        svg.text(col_x(2), 22.0, "Identification of studies via other methods", 12.0, Anchor::Start, INK, true);
    }
    // Phase bands on the left.
    for (label, from, to) in [("Identification", 0, 0), ("Screening", 1, 3), ("Included", 4, 4)] {
        let y0 = ys[from];
        let y1 = ys[to] + heights[to];
        svg.rect(4.0, y0, 28.0, y1 - y0, "#dbe7f3", None, 4.0);
        svg.vtext(22.0, (y0 + y1) / 2.0, label, 11.0, INK, true);
    }
    let geometry = |id: &str| -> (f64, f64, f64, f64) {
        let b = boxes.iter().find(|b| b.id == id).expect("a box");
        let h = box_lines(b).len() as f64 * SIZE * 1.25 + 18.0;
        let y = ys[b.row] + (heights[b.row] - h) / 2.0;
        (col_x(b.column), y, COL_W, h)
    };
    for b in &boxes {
        let (x, y, w, h) = geometry(b.id);
        svg.rect(x, y, w, h, "#ffffff", Some(INK), 0.0);
        let lines = box_lines(b);
        let lh = SIZE * 1.25;
        for (i, (line, bold)) in lines.iter().enumerate() {
            let indent = if line.starts_with("  ") { 12.0 } else { 0.0 };
            svg.text(x + 10.0 + indent, y + 9.0 + SIZE + i as f64 * lh, line.trim(), SIZE, Anchor::Start, INK, *bold);
        }
    }
    for (from, to) in arrows {
        let (fx, fy, fw, fh) = geometry(from);
        let (tx, ty, _, th) = geometry(to);
        let d = if to == "included" && from == "otherAssessed" {
            // Down the other column, then across to "Studies included in review".
            format!("M{},{} L{},{} L{},{}", fx + fw / 2.0, fy + fh, fx + fw / 2.0, ty + th / 2.0, col_x(0) + COL_W + 2.0, ty + th / 2.0)
        } else if (fy - ty).abs() < 1.0 || (tx > fx + 1.0 && fy <= ty + th && ty <= fy + fh) {
            format!("M{},{} L{},{}", fx + fw, fy + fh / 2.0, tx - 2.0, fy + fh / 2.0)
        } else {
            format!("M{},{} L{},{}", fx + fw / 2.0, fy + fh, fx + fw / 2.0, ty - 2.0)
        };
        svg.path(&d, INK, 1.2, "none", true);
    }
    svg
}

/// LaTeX for the diagram: `tikz` (a picture needing the preamble lines) or `figure`
/// (an `\includegraphics` or `\includesvg` figure for the exported image file).
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Latex {
    /// Lines for the preamble (`\usepackage`, `\usetikzlibrary`).
    pub preamble: Vec<String>,
    pub body: String,
    /// For `figure`: the image file the body includes, and its format.
    pub file: Option<String>,
}

pub fn tikz(p: &Prisma, marker: &str) -> Latex {
    let (boxes, arrows) = flow(p);
    let mut body = format!("% {marker}\n% PRISMA 2020 flow diagram {CITATION_TOKEN}, generated by Key from the review's counts.\n\\begin{{figure}}[htbp]\n\\centering\n\\begin{{tikzpicture}}[\n  node distance=7mm and 10mm,\n  box/.style={{draw, rectangle, text width=58mm, align=left, inner sep=2.5mm, font=\\small}},\n  phase/.style={{draw=none, fill=blue!12, rounded corners=1mm, minimum width=6mm, font=\\small\\bfseries}},\n  arrow/.style={{-{{Stealth[length=2.2mm]}}, thick}}\n]\n");
    let node_text = |b: &FlowBox| -> String {
        b.lines.iter().enumerate().map(|(i, l)| {
            let t = tex(l.trim());
            if i == 0 && b.lines.len() > 1 { format!("\\textbf{{{t}}}") } else if l.starts_with("  ") { format!("\\hspace*{{3mm}}{t}") } else { t }
        }).collect::<Vec<_>>().join("\\\\ ")
    };
    let place = |b: &FlowBox| -> String {
        match (b.id, b.column) {
            ("identified", _) => String::new(),
            ("other", _) => "right=of removed".into(),
            // The other column's boxes sit level with the main column's boxes of their row.
            ("otherSought", _) => "at={(other |- sought)}".into(),
            ("otherAssessed", _) => "at={(other |- assessed)}".into(),
            (_, 1 | 3) => format!("right=of {}", boxes.iter().find(|o| o.row == b.row && o.column == b.column - 1).map(|o| o.id).unwrap_or("identified")),
            _ => format!("below=of {}", boxes.iter().filter(|o| o.column == 0 && o.row + 1 == b.row).map(|o| o.id).next().unwrap_or("identified")),
        }
    };
    for b in &boxes {
        let at = place(b);
        let pos = if at.is_empty() { String::new() } else { format!(", {at}") };
        body.push_str(&format!("\\node[box{pos}] ({}) {{{}}};\n", b.id, node_text(b)));
    }
    for (from, to) in &arrows {
        let (fb, tb) = (boxes.iter().find(|b| b.id == *from).unwrap(), boxes.iter().find(|b| b.id == *to).unwrap());
        if fb.row == tb.row {
            body.push_str(&format!("\\draw[arrow] ({from}.east) -- ({to}.west);\n"));
        } else if tb.column < fb.column {
            body.push_str(&format!("\\draw[arrow] ({from}.south) |- ({to}.east);\n"));
        } else {
            body.push_str(&format!("\\draw[arrow] ({from}) -- ({to});\n"));
        }
    }
    if boxes.iter().any(|b| b.id == "otherSought") {
        body.push_str("\\node[anchor=south west, inner sep=0pt, font=\\small\\bfseries] at ([yshift=2mm]other.north west) {Identification of studies via other methods};\n");
    }
    body.push_str("\\coordinate (phases) at ([xshift=-5mm]identified.west);\n");
    for (label, first, last) in [("Identification", "identified", "identified"), ("Screening", "screened", "assessed"), ("Included", "included", "included")] {
        body.push_str(&format!("\\path ({first}.north) -- ({last}.south) coordinate[midway] (phase-{label});\n"));
        body.push_str(&format!("\\node[phase, rotate=90, anchor=south] at (phases |- phase-{label}) {{{label}}};\n"));
    }
    body.push_str("\\end{tikzpicture}\n\\caption{PRISMA 2020 flow diagram " );
    body.push_str(&format!("{CITATION_TOKEN}.}}\n\\label{{fig:prisma}}\n\\end{{figure}}\n"));
    Latex { preamble: vec!["\\usepackage{tikz}".into(), "\\usetikzlibrary{positioning,arrows.meta,calc}".into()], body, file: None }
}

pub fn latex_figure(file_stem: &str, svg_format: bool, marker: &str) -> Latex {
    let (preamble, include, file) = if svg_format {
        (vec!["\\usepackage{svg} % needs Inkscape and --shell-escape".to_string()], format!("\\includesvg[width=\\linewidth]{{{file_stem}}}"), format!("{file_stem}.svg"))
    } else {
        (vec!["\\usepackage{graphicx}".to_string()], format!("\\includegraphics[width=\\linewidth]{{{file_stem}.png}}"), format!("{file_stem}.png"))
    };
    Latex {
        preamble,
        body: format!("% {marker}\n\\begin{{figure}}[htbp]\n\\centering\n{include}\n\\caption{{PRISMA 2020 flow diagram {CITATION_TOKEN}.}}\n\\label{{fig:prisma}}\n\\end{{figure}}\n"),
        file: Some(file),
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::prisma::SourceCount;

    pub fn sample() -> Prisma {
        Prisma {
            databases: vec![SourceCount { id: "s1".into(), label: "MEDLINE".into(), kind: "database".into(), count: 620 }, SourceCount { id: "s2".into(), label: "Embase".into(), kind: "database".into(), count: 480 }],
            other: vec![],
            identified: 1100,
            identified_other: 0,
            duplicates: 300,
            screened: 800,
            excluded_screening: 690,
            sought: 110,
            not_retrieved: 6,
            assessed: 104,
            excluded_reasons: vec![("Wrong study design".into(), 40), ("Wrong outcome".into(), 22)],
            excluded_fulltext: 62,
            included: 42,
            pending: 0,
            other_flow: Default::default(),
        }
    }

    /// The sample with records from citation searching in the template's other column.
    pub fn sample_other() -> Prisma {
        let mut p = sample();
        p.other = vec![SourceCount { id: "c".into(), label: "Citation searching".into(), kind: "citations".into(), count: 25 }];
        p.identified_other = 25;
        p.other_flow = crate::prisma::OtherFlow { screened_out: 5, sought: 20, not_retrieved: 2, assessed: 18, excluded_reasons: vec![("Wrong population".into(), 15)], excluded_fulltext: 15, included: 3 };
        p.included += 3;
        p
    }

    #[test]
    fn other_methods_have_the_templates_separate_column() {
        let plain = svg(&sample()).finish();
        assert!(!plain.contains("via other methods"));
        let p = sample_other();
        let (boxes, arrows) = flow(&p);
        assert!(arrows.contains(&("otherAssessed", "included")) && !arrows.contains(&("other", "screened")) && boxes.iter().filter(|b| b.column >= 2).count() == 5);
        let s = svg(&p).finish();
        for text in ["Identification of studies via other methods", "Citation searching (n = 25)", "Reports sought for retrieval (n = 20)", "Reports not retrieved (n = 2)", "Reports assessed for eligibility (n = 18)", "Wrong population (n = 15)", "Studies included in review (n = 45)"] {
            assert!(s.contains(text), "{text}");
        }
        assert_eq!(s.matches("marker-end").count(), 13);
        let t = tikz(&p, "m").body;
        assert!(t.contains("\\node[box, at={(other |- sought)}] (otherSought)"));
        assert!(t.contains("\\node[box, right=of otherAssessed] (otherExcluded)"));
        assert!(t.contains("\\draw[arrow] (otherAssessed.south) |- (included.east);"));
        assert!(t.contains("\\draw[arrow] (other) -- (otherSought);"));
        assert!(t.contains("Identification of studies via other methods"));
    }

    #[test]
    fn the_diagram_has_prisma_2020_boxes() {
        let s = svg(&sample()).finish();
        for text in ["Records identified from:", "MEDLINE (n = 620)", "Duplicate records (n = 300)", "Records screened (n = 800)", "Reports not retrieved (n = 6)", "Wrong study design (n = 40)", "Studies included in review (n = 42)", "Identification", "Screening", "Included"] {
            assert!(s.contains(text), "{text}");
        }
        assert_eq!(s.matches("marker-end").count(), 8);
        let t = tikz(&sample(), "key-review:r1/prisma");
        assert_eq!(t.preamble, vec!["\\usepackage{tikz}", "\\usetikzlibrary{positioning,arrows.meta,calc}"]);
        assert!(t.body.starts_with("% key-review:r1/prisma"));
        assert!(t.body.contains("\\node[box, below=of screened] (sought)"));
        assert!(t.body.contains("\\node[box, right=of assessed] (excludedFulltext)"));
        assert!(t.body.contains("\\draw[arrow] (assessed.east) -- (excludedFulltext.west);"));
        assert_eq!(t.body.matches("\\begin{tikzpicture}").count(), 1);
        let f = latex_figure("prisma-flow", false, "key-review:r1/prisma");
        assert!(f.body.contains("\\includegraphics[width=\\linewidth]{prisma-flow.png}"));
    }
}
