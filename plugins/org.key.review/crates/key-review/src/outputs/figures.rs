//! Document figures from the shared result shapes: forest and funnel plots (any runner's
//! `AnalysisResult`), risk-of-bias traffic-light and summary plots (assessments), and
//! full-text retrieval coverage (PRISMA counts).
use super::svg::{Anchor, INK, MUTED, RULE, Svg, n, text_width};
use crate::analysis::{AnalysisResult, funnel as funnel_data};
use crate::prisma::Prisma;
use crate::rob::Tool;
use crate::rob::db::Assessment;

fn fmt(v: f64) -> String {
    format!("{v:.2}")
}

/// Ticks for an axis on the analysis scale: nice values on the outcome scale.
fn ticks(lo: f64, hi: f64, ratio: bool) -> Vec<f64> {
    if ratio {
        let candidates = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1.0, 2.0, 5.0, 10.0, 20.0, 50.0, 100.0];
        let inside: Vec<f64> = candidates.iter().map(|c: &f64| c.ln()).filter(|v| *v >= lo - 1e-9 && *v <= hi + 1e-9).collect();
        if inside.len() > 7 {
            return inside.into_iter().filter(|v| [0.01f64, 0.1, 1.0, 10.0, 100.0].iter().any(|c| (c.ln() - v).abs() < 1e-9)).collect();
        }
        return inside;
    }
    let span = (hi - lo).max(1e-9);
    let raw = span / 5.0;
    let mag = 10f64.powf(raw.log10().floor());
    let step = [1.0, 2.0, 2.5, 5.0, 10.0].iter().map(|m| m * mag).find(|s| *s >= raw).unwrap_or(raw);
    let mut v = (lo / step).ceil() * step;
    let mut out = Vec::new();
    while v <= hi + 1e-9 {
        out.push(if v.abs() < 1e-12 { 0.0 } else { v });
        v += step;
    }
    out
}

/// A forest plot: one row per study (estimate, CI, weight), the pooled diamond, the line of no
/// effect, heterogeneity under the plot.
pub fn forest(result: &AnalysisResult, title: &str) -> Svg {
    let ratio = result.transform == "exp";
    let size = 11.0;
    let row_h = 20.0;
    let label_w = result.studies.iter().map(|s| text_width(&s.label, size)).fold(text_width("Study", size), f64::max).min(220.0) + 16.0;
    let plot_w = 260.0;
    let right_w = 190.0;
    let width = 16.0 + label_w + plot_w + right_w + 16.0;
    let top = 44.0;
    let k = result.studies.len();
    let diamond_y = top + (k as f64 + 0.8) * row_h;
    let height = diamond_y + 70.0;
    let mut svg = Svg::new(width, height, &format!("Forest plot: {title}"));
    let (mut lo, mut hi) = result.studies.iter().fold((result.pooled.ci_low, result.pooled.ci_high), |(lo, hi), s| (lo.min(s.ci_low), hi.max(s.ci_high)));
    lo = lo.min(0.0);
    hi = hi.max(0.0);
    let pad = (hi - lo) * 0.05;
    let (lo, hi) = (lo - pad, hi + pad);
    let x0 = 16.0 + label_w;
    let x = |v: f64| x0 + (v.clamp(lo, hi) - lo) / (hi - lo) * plot_w;
    let rx = x0 + plot_w + 12.0;
    svg.text(16.0, 18.0, title, 13.0, Anchor::Start, INK, true);
    svg.text(16.0, top - 8.0, "Study", size, Anchor::Start, INK, true);
    let unit = if ratio { result.measure.clone() } else { format!("{} ", result.measure).trim().to_string() };
    svg.text(rx + 110.0, top - 8.0, &format!("{unit} [{}% CI]", (result.level * 100.0).round()), size, Anchor::End, INK, true);
    svg.text(width - 16.0, top - 8.0, "Weight", size, Anchor::End, INK, true);
    let max_w = result.studies.iter().map(|s| s.weight).fold(0.0, f64::max).max(1e-9);
    for (i, s) in result.studies.iter().enumerate() {
        let y = top + (i as f64 + 0.5) * row_h;
        let label = if text_width(&s.label, size) > label_w - 16.0 { format!("{}…", s.label.chars().take(((label_w - 24.0) / (size * 0.55)) as usize).collect::<String>()) } else { s.label.clone() };
        svg.text(16.0, y + 4.0, &label, size, Anchor::Start, INK, false);
        svg.line(x(s.ci_low), y, x(s.ci_high), y, INK, 1.0, false);
        let half = 2.5 + 5.5 * (s.weight / max_w).sqrt();
        svg.rect(x(s.yi) - half, y - half, half * 2.0, half * 2.0, INK, None, 0.0);
        svg.text(rx + 110.0, y + 4.0, &format!("{} [{}, {}]", fmt(result.show(s.yi)), fmt(result.show(s.ci_low)), fmt(result.show(s.ci_high))), size, Anchor::End, INK, false);
        svg.text(width - 16.0, y + 4.0, &format!("{:.1}%", s.weight), size, Anchor::End, MUTED, false);
    }
    let p = &result.pooled;
    let model = match result.method.as_str() {
        "fe" => "Common effect".to_string(),
        m => format!("Random effects ({})", m.to_uppercase()),
    };
    svg.text(16.0, diamond_y + 4.0, &model, size, Anchor::Start, INK, true);
    svg.polygon(&[(x(p.ci_low), diamond_y), (x(p.estimate), diamond_y - 6.0), (x(p.ci_high), diamond_y), (x(p.estimate), diamond_y + 6.0)], INK);
    svg.text(rx + 110.0, diamond_y + 4.0, &format!("{} [{}, {}]", fmt(result.show(p.estimate)), fmt(result.show(p.ci_low)), fmt(result.show(p.ci_high))), size, Anchor::End, INK, true);
    svg.text(width - 16.0, diamond_y + 4.0, "100%", size, Anchor::End, INK, true);
    // Null line and axis.
    let axis_y = diamond_y + 16.0;
    svg.line(x(0.0), top - 2.0, x(0.0), axis_y, RULE, 1.0, true);
    svg.line(x0, axis_y, x0 + plot_w, axis_y, INK, 1.0, false);
    for t in ticks(lo, hi, ratio) {
        svg.line(x(t), axis_y, x(t), axis_y + 4.0, INK, 1.0, false);
        let shown = if ratio { t.exp() } else { t };
        svg.text(x(t), axis_y + 15.0, &n(shown), 10.0, Anchor::Middle, INK, false);
    }
    let h = &result.heterogeneity;
    let het = if result.method == "fe" {
        format!("Heterogeneity: Q = {:.2}, df = {}, p {}; I² = {:.0}%", h.q, h.df, pfmt(h.p_q), h.i2)
    } else {
        format!("Heterogeneity: τ² = {:.3}, I² = {:.0}%, Q = {:.2} (df = {}), p {}", h.tau2, h.i2, h.q, h.df, pfmt(h.p_q))
    };
    svg.text(16.0, height - 14.0, &het, 10.0, Anchor::Start, MUTED, false);
    svg
}

pub fn pfmt(p: f64) -> String {
    if p < 0.001 { "< 0.001".into() } else { format!("= {p:.3}") }
}

/// A funnel plot: effects against standard errors (inverted), with the pseudo 95% region
/// around the common-effect estimate.
pub fn funnel(result: &AnalysisResult, title: &str) -> Svg {
    let f = funnel_data(result);
    let (width, height) = (480.0, 360.0);
    let (left, top, plot_w, plot_h) = (60.0, 36.0, 390.0, 270.0);
    let mut svg = Svg::new(width, height, &format!("Funnel plot: {title}"));
    let max_se = f.max_se.max(1e-6);
    let spread = 1.96 * max_se;
    let (mut lo, mut hi) = (f.center - spread, f.center + spread);
    for (_, yi, _) in &f.points {
        lo = lo.min(*yi);
        hi = hi.max(*yi);
    }
    let pad = (hi - lo) * 0.05;
    let (lo, hi) = (lo - pad, hi + pad);
    let x = |v: f64| left + (v - lo) / (hi - lo) * plot_w;
    let y = |se: f64| top + se / max_se * plot_h;
    svg.text(16.0, 20.0, title, 13.0, Anchor::Start, INK, true);
    svg.polygon(&[(x(f.center), y(0.0)), (x(f.center - spread), y(max_se)), (x(f.center + spread), y(max_se))], "#f1f3f4");
    svg.line(x(f.center), y(0.0), x(f.center - spread), y(max_se), RULE, 1.0, true);
    svg.line(x(f.center), y(0.0), x(f.center + spread), y(max_se), RULE, 1.0, true);
    svg.line(x(f.center), y(0.0), x(f.center), y(max_se), INK, 1.0, false);
    for (_, yi, se) in &f.points {
        svg.circle(x(*yi), y(*se), 3.5, INK, None);
    }
    svg.line(left, top + plot_h, left + plot_w, top + plot_h, INK, 1.0, false);
    svg.line(left, top, left, top + plot_h, INK, 1.0, false);
    let ratio = result.transform == "exp";
    for t in ticks(lo, hi, ratio) {
        svg.line(x(t), top + plot_h, x(t), top + plot_h + 4.0, INK, 1.0, false);
        svg.text(x(t), top + plot_h + 16.0, &n(if ratio { t.exp() } else { t }), 10.0, Anchor::Middle, INK, false);
    }
    for t in ticks(0.0, max_se, false) {
        svg.text(left - 6.0, y(t) + 3.0, &n(t), 10.0, Anchor::End, INK, false);
    }
    svg.text(left + plot_w / 2.0, height - 8.0, &if ratio { format!("{} (log scale)", result.measure) } else { result.measure.clone() }, 11.0, Anchor::Middle, INK, false);
    svg.vtext(20.0, top + plot_h / 2.0, "Standard error", 11.0, INK, false);
    svg
}

/// Colours for risk-of-bias levels (the robvis palette's hues, readable in print).
pub fn tone(tone: &str) -> &'static str {
    match tone {
        "green" => "#2e9e44",
        "amber" => "#e0a800",
        "red" => "#c62828",
        "darkred" => "#7b1010",
        _ => "#9aa0a6",
    }
}

/// The traffic-light plot: a row per study, a column per domain and overall.
pub fn rob_traffic(tool: &Tool, assessments: &[Assessment]) -> Svg {
    let size = 11.0;
    let label_w = assessments.iter().map(|a| text_width(&a.study, size)).fold(text_width("Study", size), f64::max).min(220.0) + 20.0;
    let col = 40.0;
    let cols = tool.domains.len() + 1;
    let top = 56.0;
    let row_h = 30.0;
    let legend_h = 24.0 + 16.0 * (tool.levels.len() as f64 + tool.domains.len() as f64);
    let width = (16.0 + label_w + col * cols as f64 + 16.0).max(380.0);
    let height = top + row_h * assessments.len() as f64 + legend_h + 12.0;
    let mut svg = Svg::new(width, height, &format!("Risk of bias ({}): traffic-light plot", tool.name));
    svg.text(16.0, 20.0, &format!("Risk of bias: {}", tool.name), 13.0, Anchor::Start, INK, true);
    for (i, d) in tool.domains.iter().map(|d| d.short.as_str()).chain(std::iter::once("Overall")).enumerate() {
        svg.text(16.0 + label_w + col * (i as f64 + 0.5), top - 10.0, d, size, Anchor::Middle, INK, true);
    }
    for (r, a) in assessments.iter().enumerate() {
        let y = top + row_h * (r as f64 + 0.5);
        if r % 2 == 0 {
            svg.rect(12.0, y - row_h / 2.0, width - 24.0, row_h, "#f8f9fa", None, 0.0);
        }
        svg.text(16.0, y + 4.0, &a.study, size, Anchor::Start, INK, false);
        let judged = a.domains.iter().map(|d| d.judgement.clone()).chain(std::iter::once(a.overall.judgement.clone()));
        for (i, j) in judged.enumerate() {
            let cx = 16.0 + label_w + col * (i as f64 + 0.5);
            match j.as_deref().and_then(|j| tool.level(j)) {
                Some(level) => {
                    svg.circle(cx, y, 11.0, tone(&level.tone), None);
                    svg.text(cx, y + 4.0, &level.symbol, 12.0, Anchor::Middle, "#ffffff", true);
                }
                None => svg.circle(cx, y, 11.0, "#ffffff", Some(RULE)),
            }
        }
    }
    let mut ly = top + row_h * assessments.len() as f64 + 24.0;
    for d in &tool.domains {
        svg.text(16.0, ly, &format!("{}: {}", d.short, d.label), 10.0, Anchor::Start, MUTED, false);
        ly += 16.0;
    }
    for level in &tool.levels {
        svg.circle(22.0, ly - 4.0, 6.0, tone(&level.tone), None);
        svg.text(34.0, ly, &level.label, 10.0, Anchor::Start, INK, false);
        ly += 16.0;
    }
    svg
}

/// The summary plot: per domain, the share of studies at each level (stacked bars).
pub fn rob_summary(tool: &Tool, assessments: &[Assessment]) -> Svg {
    let size = 11.0;
    let label_w = tool.domains.iter().map(|d| text_width(&d.label, size)).fold(text_width("Overall", size), f64::max).min(260.0) + 20.0;
    let bar_w = 320.0;
    let top = 40.0;
    let row_h = 26.0;
    let rows = tool.domains.len() + 1;
    let width = 16.0 + label_w + bar_w + 16.0;
    let height = top + row_h * rows as f64 + 56.0;
    let mut svg = Svg::new(width, height, &format!("Risk of bias ({}): summary plot", tool.name));
    svg.text(16.0, 20.0, &format!("Risk of bias across studies: {}", tool.name), 13.0, Anchor::Start, INK, true);
    let total = assessments.len().max(1) as f64;
    let judgement_sets: Vec<(String, Vec<Option<String>>)> = tool
        .domains
        .iter()
        .enumerate()
        .map(|(i, d)| (d.label.clone(), assessments.iter().map(|a| a.domains[i].judgement.clone()).collect()))
        .chain(std::iter::once(("Overall".to_string(), assessments.iter().map(|a| a.overall.judgement.clone()).collect())))
        .collect();
    for (r, (label, judgements)) in judgement_sets.iter().enumerate() {
        let y = top + row_h * r as f64;
        svg.text(16.0 + label_w - 10.0, y + row_h / 2.0 + 4.0, label, size, Anchor::End, INK, r == rows - 1);
        let mut x = 16.0 + label_w;
        for level in &tool.levels {
            let count = judgements.iter().filter(|j| j.as_deref() == Some(level.id.as_str())).count() as f64;
            let w = count / total * bar_w;
            svg.rect(x, y + 4.0, w, row_h - 8.0, tone(&level.tone), None, 0.0);
            x += w;
        }
        let missing = judgements.iter().filter(|j| j.is_none()).count() as f64;
        svg.rect(x, y + 4.0, missing / total * bar_w, row_h - 8.0, "#e8eaed", None, 0.0);
    }
    let axis_y = top + row_h * rows as f64 + 4.0;
    for pct in [0, 25, 50, 75, 100] {
        let x = 16.0 + label_w + bar_w * pct as f64 / 100.0;
        svg.line(x, axis_y, x, axis_y + 4.0, INK, 1.0, false);
        svg.text(x, axis_y + 16.0, &format!("{pct}%"), 10.0, Anchor::Middle, INK, false);
    }
    let mut lx = 16.0 + label_w;
    for level in &tool.levels {
        svg.rect(lx, height - 18.0, 10.0, 10.0, tone(&level.tone), None, 0.0);
        svg.text(lx + 14.0, height - 9.0, &level.label, 10.0, Anchor::Start, INK, false);
        lx += 22.0 + text_width(&level.label, 10.0);
    }
    svg
}

/// Full-text retrieval coverage: sought, retrieved, not retrieved.
pub fn coverage(p: &Prisma) -> Svg {
    // Both PRISMA columns: reports from databases and from other methods.
    let (sought, not_retrieved) = (p.sought + p.other_flow.sought, p.not_retrieved + p.other_flow.not_retrieved);
    let retrieved = sought.saturating_sub(not_retrieved);
    let rows = [("Sought for retrieval", sought, INK), ("Retrieved", retrieved, "#2e9e44"), ("Not retrieved", not_retrieved, "#c62828")];
    let (width, height) = (460.0, 140.0);
    let mut svg = Svg::new(width, height, "Full-text retrieval coverage");
    let pct = if sought > 0 { 100.0 * retrieved as f64 / sought as f64 } else { 0.0 };
    svg.text(16.0, 20.0, &format!("Full texts retrieved: {retrieved} of {sought} ({pct:.0}%)"), 13.0, Anchor::Start, INK, true);
    let max = sought.max(1) as f64;
    for (i, (label, count, colour)) in rows.iter().enumerate() {
        let y = 40.0 + i as f64 * 30.0;
        svg.text(150.0, y + 15.0, label, 11.0, Anchor::End, INK, false);
        svg.rect(160.0, y + 4.0, *count as f64 / max * 240.0, 16.0, colour, None, 0.0);
        svg.text(166.0 + *count as f64 / max * 240.0, y + 16.0, &count.to_string(), 11.0, Anchor::Start, INK, false);
    }
    svg
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::analysis::{Runner, key::{KeyRunner, tests::bcg_input}};

    #[test]
    fn forest_and_funnel_draw_every_study() {
        let r = KeyRunner.run(&bcg_input("RR", "reml")).unwrap();
        let svg = forest(&r, "BCG vaccine and tuberculosis").finish();
        assert_eq!(svg.matches("<rect x=").count(), 13, "one square per study");
        assert!(svg.contains("0.49 [0.34, 0.70]"));
        assert!(svg.contains("Random effects (REML)"));
        assert!(svg.contains("I² = 92%"));
        let f = funnel(&r, "BCG").finish();
        assert_eq!(f.matches("<circle").count(), 13);
        assert!(ticks((0.1f64).ln(), (10f64).ln(), true).iter().any(|t| t.abs() < 1e-9));
        assert_eq!(ticks(-1.0, 1.0, false), vec![-1.0, -0.5, 0.0, 0.5, 1.0]);
    }
}
