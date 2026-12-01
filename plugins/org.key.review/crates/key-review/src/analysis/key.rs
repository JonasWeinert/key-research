//! Key's built-in runner: the Rust engine in `meta.rs` (checked against metafor).
use super::*;
use crate::meta;

pub struct KeyRunner;

pub fn pooled(p: &meta::Pooled) -> Pooled {
    Pooled { estimate: p.estimate, se: p.se, ci_low: p.lower, ci_high: p.upper, pi_low: p.pi_lower, pi_high: p.pi_upper, statistic: p.statistic, p: p.p, k: p.k }
}

pub fn heterogeneity(p: &meta::Pooled) -> Heterogeneity {
    Heterogeneity { q: p.q, df: p.df, p_q: p.q_p, i2: p.i2, tau2: p.tau2, tau: p.tau, h2: p.h2 }
}

impl Runner for KeyRunner {
    fn kind(&self) -> RunnerKind {
        RunnerKind::Key
    }
    fn run(&self, input: &AnalysisInput) -> Result<AnalysisResult, String> {
        let options = input.options.meta()?;
        let a = meta::analyse(&input.studies, &options)?;
        Ok(AnalysisResult {
            shape: SHAPE,
            runner: RunnerKind::Key,
            engine: format!("key-review {}", env!("CARGO_PKG_VERSION")),
            measure: input.options.measure.to_ascii_uppercase(),
            measure_label: a.measure_label.clone(),
            method: input.options.method.to_ascii_lowercase(),
            hartung_knapp: options.hartung_knapp,
            level: options.level,
            transform: if a.transform == "exp" { "exp".into() } else { "none".into() },
            pooled: pooled(&a.main),
            fixed: pooled(&a.fixed),
            heterogeneity: heterogeneity(&a.main),
            studies: a
                .studies
                .iter()
                .map(|s| StudyEffect { id: s.id.clone(), label: s.label.clone(), yi: s.yi, vi: s.vi, ci_low: s.lower, ci_high: s.upper, weight: s.weight, subgroup: s.subgroup.clone() })
                .collect(),
            skipped: a.skipped.clone(),
            subgroups: a.subgroups.iter().map(|g| SubgroupResult { name: g.name.clone(), pooled: pooled(&g.pooled), heterogeneity: heterogeneity(&g.pooled) }).collect(),
            subgroup_test: a.subgroup_test.as_ref().map(|t| Test { statistic: t.q, df: t.df as f64, p: t.p }),
            egger: a.egger.as_ref().map(|e| Egger { intercept: e.limit, t: e.t, df: e.df as f64, p: e.p }),
            leave_one_out: a.leave_one_out.iter().map(|l| LeaveOneOut { id: l.id.clone(), label: l.label.clone(), estimate: l.estimate, ci_low: l.lower, ci_high: l.upper, i2: l.i2 }).collect(),
            warnings: Vec::new(),
            log: None,
            script_hash: None,
        })
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// metafor's `dat.bcg` (Colditz et al. 1994): tpos, tneg, cpos, cneg, alloc.
    pub const BCG: [(&str, f64, f64, f64, f64, &str); 13] = [
        ("Aronson 1948", 4., 119., 11., 128., "random"),
        ("Ferguson & Simes 1949", 6., 300., 29., 274., "random"),
        ("Rosenthal et al 1960", 3., 228., 11., 209., "random"),
        ("Hart & Sutherland 1977", 62., 13536., 248., 12619., "random"),
        ("Frimodt-Moller et al 1973", 33., 5036., 47., 5761., "alternate"),
        ("Stein & Aronson 1953", 180., 1361., 372., 1079., "alternate"),
        ("Vandiviere et al 1973", 8., 2537., 10., 619., "random"),
        ("TPT Madras 1980", 505., 87886., 499., 87892., "random"),
        ("Coetzee & Berjak 1968", 29., 7470., 45., 7232., "random"),
        ("Rosenthal et al 1961", 17., 1699., 65., 1600., "systematic"),
        ("Comstock et al 1974", 186., 50448., 141., 27197., "systematic"),
        ("Comstock & Webster 1969", 5., 2493., 3., 2338., "systematic"),
        ("Comstock et al 1976", 27., 16886., 29., 17825., "systematic"),
    ];

    pub fn bcg_input(measure: &str, method: &str) -> AnalysisInput {
        AnalysisInput {
            id: "bcg".into(),
            label: "BCG vaccine".into(),
            options: ModelOptions { measure: measure.into(), method: method.into(), hartung_knapp: false, level: 0.95 },
            studies: BCG
                .iter()
                .enumerate()
                .map(|(i, (label, tpos, tneg, cpos, cneg, alloc))| StudyData {
                    id: format!("s{}", i + 1),
                    label: label.to_string(),
                    e1: Some(*tpos),
                    n1: Some(tpos + tneg),
                    e2: Some(*cpos),
                    n2: Some(cpos + cneg),
                    subgroup: Some(alloc.to_string()),
                    ..Default::default()
                })
                .collect(),
        }
    }

    fn close(a: f64, b: f64, what: &str) {
        assert!((a - b).abs() < 1e-4, "{what}: {a} vs metafor {b}");
    }

    /// metafor 5.2.1: `rma(measure="RR", ai=tpos, bi=tneg, ci=cpos, di=cneg, data=dat.bcg)`:
    /// estimate −0.7145, se 0.1798, ci −1.0669 to −0.3622, τ² 0.3132, I² 92.22%, Q 152.2330.
    #[test]
    fn bcg_reml_matches_metafor_through_the_runner_interface() {
        let r = KeyRunner.run(&bcg_input("RR", "reml")).unwrap();
        close(r.pooled.estimate, -0.7145, "estimate");
        close(r.pooled.se, 0.1798, "se");
        close(r.pooled.ci_low, -1.0669, "ci.lb");
        close(r.pooled.ci_high, -0.3622, "ci.ub");
        close(r.heterogeneity.tau2, 0.3132, "tau2");
        assert!((r.heterogeneity.i2 - 92.22).abs() < 0.01, "I2 {}", r.heterogeneity.i2);
        close(r.heterogeneity.q, 152.2330, "QE");
        assert_eq!(r.heterogeneity.df, 12);
        assert_eq!((r.transform.as_str(), r.studies.len(), r.runner), ("exp", 13, RunnerKind::Key));
        assert!((r.show(r.pooled.estimate) - 0.4894).abs() < 1e-3);
        // Subgroups by allocation and leave-one-out are part of the shape.
        assert_eq!(r.subgroups.len(), 3);
        assert!(r.subgroup_test.is_some());
        assert_eq!(r.leave_one_out.len(), 13);
        // regtest(model = "lm"): t −1.4013 (11 df), p 0.1887; predict(): PI −1.8667 to 0.4376.
        let egger = r.egger.as_ref().unwrap();
        close(egger.t, -1.401282, "Egger t");
        close(egger.p, 0.188707, "Egger p");
        close(r.pooled.pi_low.unwrap(), -1.866692, "pi.lb");
        close(r.pooled.pi_high.unwrap(), 0.4376276, "pi.ub");
        r.validate().unwrap();
    }

    /// metafor: `rma(..., method="DL")`: estimate −0.7141, se 0.1787, τ² 0.3088.
    #[test]
    fn bcg_dl_and_fixed_match_metafor() {
        let r = KeyRunner.run(&bcg_input("RR", "dl")).unwrap();
        close(r.pooled.estimate, -0.7141, "estimate");
        close(r.pooled.se, 0.1787, "se");
        close(r.heterogeneity.tau2, 0.3088, "tau2");
        // rma(..., method="FE"): −0.4303, se 0.0405.
        let f = KeyRunner.run(&bcg_input("RR", "fe")).unwrap();
        close(f.pooled.estimate, -0.4303, "FE estimate");
        close(f.pooled.se, 0.0405, "FE se");
        let funnel = funnel(&r);
        assert_eq!(funnel.points.len(), 13);
        close(funnel.center, -0.4303, "funnel centre is the FE estimate");
    }
}
