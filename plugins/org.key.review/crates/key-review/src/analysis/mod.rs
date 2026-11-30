//! Analyses behind one interface (docs/program/review-v2.md §3): Key's own engine, the user's
//! R (`renv`) or the user's Python (`uv`). All three take an `AnalysisInput` exported from an
//! extraction database and answer the same `AnalysisResult`, so the UI, figures and snippets
//! never care which one ran.
pub mod grade;
pub mod key;
pub mod process;
pub mod project;
pub mod python;
pub mod r;
pub mod runtime;

use crate::meta::{Measure, Method, StudyData};
use serde::{Deserialize, Serialize};

pub const SHAPE: u32 = 1;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum RunnerKind {
    #[default]
    Key,
    R,
    Python,
}

impl RunnerKind {
    pub fn parse(text: &str) -> Result<Self, String> {
        match text {
            "key" => Ok(Self::Key),
            "r" => Ok(Self::R),
            "python" => Ok(Self::Python),
            other => Err(format!("Unknown runner {other}: key, r or python")),
        }
    }
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Key => "key",
            Self::R => "r",
            Self::Python => "python",
        }
    }
}

/// The model to fit.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct ModelOptions {
    /// metafor's escalc names: RR, OR, RD, MD, SMD, GEN, …
    pub measure: String,
    /// `fe`, `dl` or `reml`.
    pub method: String,
    pub hartung_knapp: bool,
    pub level: f64,
}

impl Default for ModelOptions {
    fn default() -> Self {
        ModelOptions { measure: "RR".into(), method: "reml".into(), hartung_knapp: false, level: 0.95 }
    }
}

impl ModelOptions {
    pub fn meta(&self) -> Result<crate::meta::Options, String> {
        let method = match self.method.to_ascii_lowercase().as_str() {
            "fe" | "fixed" | "common" => Method::Fe,
            "dl" => Method::Dl,
            "reml" => Method::Reml,
            other => return Err(format!("Unknown method {other}: fe, dl or reml")),
        };
        if !(0.5..1.0).contains(&self.level) {
            return Err("The confidence level is between 0.5 and 1".into());
        }
        Ok(crate::meta::Options { measure: Measure::parse(&self.measure)?, method, hartung_knapp: self.hartung_knapp, level: self.level })
    }
}

/// What a runner analyses: one outcome's studies and the model.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AnalysisInput {
    pub id: String,
    pub label: String,
    pub options: ModelOptions,
    pub studies: Vec<StudyData>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Pooled {
    /// On the analysis scale (log for ratios; see `transform`).
    pub estimate: f64,
    pub se: f64,
    pub ci_low: f64,
    pub ci_high: f64,
    pub pi_low: Option<f64>,
    pub pi_high: Option<f64>,
    /// z, or t under Hartung–Knapp.
    pub statistic: f64,
    pub p: f64,
    pub k: usize,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Heterogeneity {
    pub q: f64,
    pub df: usize,
    pub p_q: f64,
    pub i2: f64,
    pub tau2: f64,
    pub tau: f64,
    pub h2: f64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct StudyEffect {
    pub id: String,
    pub label: String,
    pub yi: f64,
    pub vi: f64,
    pub ci_low: f64,
    pub ci_high: f64,
    /// Percent weight in the fitted model.
    pub weight: f64,
    pub subgroup: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct SubgroupResult {
    pub name: String,
    pub pooled: Pooled,
    pub heterogeneity: Heterogeneity,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Test {
    pub statistic: f64,
    pub df: f64,
    pub p: f64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Egger {
    /// The intercept (the estimate as the standard error goes to 0).
    pub intercept: f64,
    /// The test of the slope on the standard error (t on k − 2 df).
    pub t: f64,
    pub df: f64,
    pub p: f64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct LeaveOneOut {
    pub id: String,
    pub label: String,
    pub estimate: f64,
    pub ci_low: f64,
    pub ci_high: f64,
    pub i2: f64,
}

/// The one result shape all runners answer.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct AnalysisResult {
    pub shape: u32,
    pub runner: RunnerKind,
    /// The engine and its version ("key-review 0.2.0", "metafor 4.6-0", "statsmodels 0.14.4").
    pub engine: String,
    pub measure: String,
    pub measure_label: String,
    pub method: String,
    pub hartung_knapp: bool,
    pub level: f64,
    /// How to show values on the outcome's scale: `exp` for ratios, `none` otherwise.
    pub transform: String,
    pub pooled: Pooled,
    pub fixed: Pooled,
    pub heterogeneity: Heterogeneity,
    pub studies: Vec<StudyEffect>,
    pub skipped: Vec<(String, String)>,
    pub subgroups: Vec<SubgroupResult>,
    pub subgroup_test: Option<Test>,
    pub egger: Option<Egger>,
    pub leave_one_out: Vec<LeaveOneOut>,
    pub warnings: Vec<String>,
    /// The run's log file (R and Python), relative to the project folder.
    pub log: Option<String>,
    /// Hash of the script that ran (R and Python), so edited scripts show.
    pub script_hash: Option<String>,
}

impl AnalysisResult {
    /// A value on the outcome's scale.
    pub fn show(&self, v: f64) -> f64 {
        if self.transform == "exp" { v.exp() } else { v }
    }
    /// Checks a result read back from R or Python.
    pub fn validate(&self) -> Result<(), String> {
        if self.shape != SHAPE {
            return Err(format!("The result has shape {}, Key reads {SHAPE}", self.shape));
        }
        let finite = [self.pooled.estimate, self.pooled.se, self.pooled.ci_low, self.pooled.ci_high, self.heterogeneity.tau2, self.heterogeneity.i2];
        if finite.iter().any(|v| !v.is_finite()) {
            return Err("The result has values that are not numbers".into());
        }
        if self.studies.is_empty() {
            return Err("The result has no studies".into());
        }
        Ok(())
    }
}

/// Funnel plot data: each study's effect against its standard error, and the pseudo 95%
/// confidence region around the fixed-effect estimate.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Funnel {
    pub center: f64,
    pub points: Vec<(String, f64, f64)>,
    pub max_se: f64,
}

pub fn funnel(result: &AnalysisResult) -> Funnel {
    let points: Vec<(String, f64, f64)> = result.studies.iter().map(|s| (s.label.clone(), s.yi, s.vi.sqrt())).collect();
    let max_se = points.iter().map(|p| p.2).fold(0.0, f64::max) * 1.05;
    Funnel { center: result.fixed.estimate, points, max_se }
}

/// Runs an analysis with the chosen runner. R and Python need their project prepared.
pub trait Runner {
    fn kind(&self) -> RunnerKind;
    fn run(&self, input: &AnalysisInput) -> Result<AnalysisResult, String>;
}
