//! The analysis project folder, `Analysis/<review>/` in the workspace: data exports, generated
//! scripts, lockfiles, a README and run logs. It is the reproducibility package: the user can
//! open, edit, version and share it, and Key reruns what is there.
use super::{AnalysisInput, RunnerKind};
use std::path::{Path, PathBuf};

pub struct Project {
    pub root: PathBuf,
}

/// A folder name from a title: letters, digits and dashes.
pub fn slug(title: &str) -> String {
    let mut out = String::new();
    for c in title.chars() {
        if c.is_alphanumeric() {
            out.extend(c.to_lowercase());
        } else if !out.ends_with('-') && !out.is_empty() {
            out.push('-');
        }
    }
    let out = out.trim_end_matches('-').chars().take(60).collect::<String>();
    if out.is_empty() { "review".into() } else { out }
}

fn csv_field(text: &str) -> String {
    if text.contains([',', '"', '\n']) { format!("\"{}\"", text.replace('"', "\"\"")) } else { text.to_string() }
}

fn num(v: Option<f64>) -> String {
    v.filter(|v| v.is_finite()).map(|v| format!("{v}")).unwrap_or_else(|| "NA".into())
}

pub const COLUMNS: &[&str] = &["id", "label", "subgroup", "e1", "n1", "e2", "n2", "m1", "sd1", "m2", "sd2", "estimate", "se", "lower", "upper", "ratio"];

/// The further columns, when mapped: each estimate's study (`cluster`), its contrast
/// (`treatment`, `comparator`) and the moderators (`mod1`, `mod2`, …, named in spec.json).
fn extra_columns(input: &AnalysisInput) -> Vec<String> {
    let mut names = Vec::new();
    if input.cluster.len() == input.studies.len() && !input.cluster.is_empty() {
        names.push("cluster".to_string());
    }
    if input.treatments.len() == input.studies.len() && !input.treatments.is_empty() {
        names.extend(["treatment".to_string(), "comparator".to_string()]);
    }
    names.extend((1..=input.moderators.len()).map(|i| format!("mod{i}")));
    names
}

/// What spec.json says about the moderator columns.
pub fn moderator_spec(input: &AnalysisInput) -> serde_json::Value {
    serde_json::Value::Array(input.moderators.iter().enumerate().map(|(i, m)| serde_json::json!({ "column": format!("mod{}", i + 1), "name": m.name, "kind": m.kind })).collect())
}

/// The studies as the scripts read them (NA for missing values).
pub fn studies_csv(input: &AnalysisInput) -> String {
    let extra = extra_columns(input);
    let mut out = COLUMNS.iter().map(|c| c.to_string()).chain(extra.iter().cloned()).collect::<Vec<_>>().join(",");
    out.push('\n');
    for (index, s) in input.studies.iter().enumerate() {
        let row = [
            csv_field(&s.id),
            csv_field(&s.label),
            csv_field(s.subgroup.as_deref().unwrap_or("")),
            num(s.e1), num(s.n1), num(s.e2), num(s.n2), num(s.m1), num(s.sd1), num(s.m2), num(s.sd2),
            num(s.estimate), num(s.se), num(s.lower), num(s.upper),
            if s.ratio { "TRUE".into() } else { "FALSE".into() },
        ];
        let mut row = row.to_vec();
        for name in &extra {
            row.push(match name.as_str() {
                "cluster" => csv_field(&input.cluster[index]),
                "treatment" => csv_field(&input.treatments[index].0),
                "comparator" => csv_field(&input.treatments[index].1),
                m => match input.moderators[m[3..].parse::<usize>().unwrap_or(1) - 1].values.get(index) {
                    Some(crate::metareg::ModValue::Num(v)) => num(Some(*v)),
                    Some(crate::metareg::ModValue::Cat(c)) => csv_field(c),
                    _ => "NA".into(),
                },
            });
        }
        out.push_str(&row.join(","));
        out.push('\n');
    }
    out
}

impl Project {
    pub fn new(workspace: &Path, review_title: &str) -> Self {
        Project { root: workspace.join("Analysis").join(slug(review_title)) }
    }
    pub fn runner_dir(&self, kind: RunnerKind) -> PathBuf {
        self.root.join(kind.as_str())
    }
    pub fn result_path(&self, kind: RunnerKind) -> PathBuf {
        self.root.join("results").join(format!("{}.json", kind.as_str()))
    }
    pub fn new_log(&self, kind: RunnerKind) -> PathBuf {
        let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        self.root.join("logs").join(format!("{}-{stamp}.log", kind.as_str()))
    }

    /// Writes the data and, for a runner whose script is missing (or when asked), the script
    /// and its project files. Never overwrites an edited script unless `overwrite`.
    pub fn export(&self, input: &AnalysisInput, kind: RunnerKind, overwrite: bool) -> Result<Vec<PathBuf>, String> {
        let io = |e: std::io::Error| e.to_string();
        for dir in ["data", "results", "logs"] {
            std::fs::create_dir_all(self.root.join(dir)).map_err(io)?;
        }
        let mut written = Vec::new();
        let mut write = |path: PathBuf, text: &str, replace: bool| -> Result<(), String> {
            if replace || !path.exists() {
                if let Some(parent) = path.parent() {
                    std::fs::create_dir_all(parent).map_err(io)?;
                }
                std::fs::write(&path, text).map_err(io)?;
                written.push(path);
            }
            Ok(())
        };
        write(self.root.join("data/studies.csv"), &studies_csv(input), true)?;
        let spec = serde_json::to_string_pretty(&serde_json::json!({ "id": input.id, "label": input.label, "options": input.options, "moderators": moderator_spec(input) })).map_err(|e| e.to_string())?;
        write(self.root.join("data/spec.json"), &spec, true)?;
        write(self.root.join("README.md"), &readme(input), false)?;
        write(self.root.join(".gitignore"), "r/renv/library/\nr/renv/staging/\npython/.venv/\n", false)?;
        match kind {
            RunnerKind::R => {
                write(self.root.join("r/analysis.R"), super::r::SCRIPT, overwrite)?;
            }
            RunnerKind::Python => {
                write(self.root.join("python/analysis.py"), super::python::SCRIPT, overwrite)?;
                write(self.root.join("python/requirements.txt"), super::python::REQUIREMENTS, overwrite)?;
            }
            RunnerKind::Key => {}
        }
        Ok(written)
    }

    /// The script's content hash (to show when the user edited it).
    pub fn script_hash(&self, kind: RunnerKind) -> Option<String> {
        use sha2::{Digest, Sha256};
        let path = match kind {
            RunnerKind::R => self.root.join("r/analysis.R"),
            RunnerKind::Python => self.root.join("python/analysis.py"),
            RunnerKind::Key => return None,
        };
        let bytes = std::fs::read(path).ok()?;
        Some(Sha256::digest(&bytes).iter().take(8).map(|b| format!("{b:02x}")).collect())
    }

    pub fn read_result(&self, kind: RunnerKind) -> Result<super::AnalysisResult, String> {
        let path = self.result_path(kind);
        let text = std::fs::read_to_string(&path).map_err(|e| format!("{}: {e}", path.display()))?;
        let mut result: super::AnalysisResult = serde_json::from_str(&text).map_err(|e| format!("The {} result is not in Key's shape: {e}", kind.as_str()))?;
        result.runner = kind;
        result.validate()?;
        result.script_hash = self.script_hash(kind);
        Ok(result)
    }
}

fn readme(input: &AnalysisInput) -> String {
    format!(
        "# Analysis: {label}\n\n\
Generated by Key's systematic review plugin. This folder is the analysis's reproducibility\n\
package: it holds the data Key exported, the scripts, the exact package versions and a log of\n\
every run. You can edit the scripts; Key runs your edited version and records its hash.\n\n\
| Path | What |\n|---|---|\n\
| `data/studies.csv` | one row per study, exported from the review's extraction database |\n\
| `data/spec.json` | the model: measure, method (fe, dl, reml), Hartung–Knapp, level, and the further analyses (meta-regression, multilevel, trim and fill, network) |\n\
| `r/analysis.R` | R: metafor (Viechtbauer 2010); `r/renv.lock` pins every package |\n\
| `python/analysis.py` | Python: PyMARE, NumPy and SciPy; `python/requirements.lock` pins them |\n\
| `results/<runner>.json` | the result in Key's shape (the same for Key, R and Python) |\n\
| `logs/` | output of every run |\n\n\
## Run it outside Key\n\n\
R (4.x):\n\n```sh\ncd r\nRscript -e 'renv::restore()'\nRscript analysis.R ..\n```\n\n\
Python (with uv):\n\n```sh\ncd python\nuv venv && uv pip install -r requirements.lock\nuv run python analysis.py ..\n```\n\n\
## Cite\n\n\
- Viechtbauer W. Conducting meta-analyses in R with the metafor package. J Stat Softw. 2010;36(3):1–48. doi:10.18637/jss.v036.i03\n\
- Salo T, Yarkoni T, Nichols TE, et al. PyMARE: Python Meta-Analysis & Regression Engine. https://github.com/neurostuff/PyMARE\n\
- Virtanen P, et al. SciPy 1.0: fundamental algorithms for scientific computing in Python. Nat Methods. 2020;17:261–272.\n\
- Harris CR, et al. Array programming with NumPy. Nature. 2020;585:357–362.\n",
        label = input.label
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slugs_and_csv() {
        assert_eq!(slug("Exercise & depression: a review"), "exercise-depression-a-review");
        assert_eq!(slug("  "), "review");
        let input = crate::analysis::key::tests::bcg_input("RR", "reml");
        let csv = studies_csv(&input);
        assert!(csv.starts_with("id,label,subgroup,e1,n1,e2,n2"));
        assert!(csv.contains("s1,Aronson 1948,random,4,123,11,139,NA"));
        assert!(csv.contains("\"Ferguson & Simes 1949\"") || csv.contains("Ferguson & Simes 1949"));
    }

    #[test]
    fn export_keeps_an_edited_script() {
        let dir = tempfile::tempdir().unwrap();
        let project = Project::new(dir.path(), "BCG");
        let input = crate::analysis::key::tests::bcg_input("RR", "reml");
        project.export(&input, RunnerKind::R, false).unwrap();
        let script = project.root.join("r/analysis.R");
        std::fs::write(&script, "# mine\n").unwrap();
        project.export(&input, RunnerKind::R, false).unwrap();
        assert_eq!(std::fs::read_to_string(&script).unwrap(), "# mine\n");
        project.export(&input, RunnerKind::R, true).unwrap();
        assert_ne!(std::fs::read_to_string(&script).unwrap(), "# mine\n");
        assert!(project.root.join("README.md").is_file() && project.root.join("data/spec.json").is_file());
    }
}
