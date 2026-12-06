//! A review end to end over a real store, through the host commands the typed actions run:
//! records from two searches with duplicates, blind screening by two reviewers, a conflict
//! resolved by the lead, PRISMA counts, extraction, Key's analysis, RoB 2, outputs for
//! documents and their refresh. R and Python run when this Mac has them (else skipped, said so).
use crate::Review;
use crate::analysis::key::tests::BCG;
use serde_json::{Value as Json, json};

struct Fixture {
    _dir: tempfile::TempDir,
    review: Review,
    id: String,
}

impl Fixture {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let store = key_store::Store::open(dir.path()).unwrap();
        let review = Review::over(store, dir.path().to_path_buf());
        let created = review.run("review_create", &json!({ "title": "BCG vaccine and tuberculosis", "team": [
            { "id": "ann", "name": "Ann", "role": "reviewer" }, { "id": "bob", "name": "Bob", "role": "reviewer" }, { "id": "lead", "name": "Lea", "role": "lead" }
        ], "protocol": { "question": "Does BCG prevent tuberculosis?", "pico": { "population": "people at risk of tuberculosis" },
            "eligibility": [{ "id": "design", "label": "Not a controlled trial", "kind": "exclude" }, { "id": "outcome", "label": "No tuberculosis outcome", "kind": "exclude" }],
            "reviewersPerRecord": 2, "blind": true, "kind": "systematic" } })).unwrap();
        let id = created["id"].as_str().unwrap().to_string();
        Fixture { _dir: dir, review, id }
    }
    fn run(&self, command: &str, mut args: Json) -> Json {
        args["reviewId"] = json!(self.id);
        self.review.run(command, &args).unwrap_or_else(|e| panic!("{command}: {e}"))
    }
    fn fails(&self, command: &str, mut args: Json) -> String {
        args["reviewId"] = json!(self.id);
        self.review.run(command, &args).unwrap_err()
    }
    fn records(&self) -> Vec<Json> {
        let spec = self.run("review_get", json!({}));
        let db = spec["databases"]["records"].as_str().unwrap();
        let rows = crate::dbs::Databases::rows(&crate::dbs::StoreDatabases(self.store()), db).unwrap();
        rows.into_iter().map(|r| json!({ "id": r.id, "cells": r.cells, "subject": r.subject })).collect()
    }
    fn store(&self) -> key_store::Store {
        key_store::Store::open(self._dir.path()).unwrap()
    }
    fn row(&self, title: &str) -> String {
        self.records().into_iter().find(|r| r["cells"]["title"] == title && r["cells"]["stage"] != "duplicate").unwrap()["id"].as_str().unwrap().to_string()
    }
}

fn trial_title(i: usize) -> String {
    format!("BCG trial {i} ({})", BCG[i - 1].0.split(' ').next().unwrap())
}

fn bcg_records() -> Vec<Json> {
    BCG.iter().enumerate().map(|(i, (label, ..))| {
        let (author, year) = label.rsplit_once(' ').unwrap();
        json!({ "title": trial_title(i + 1), "authors": [author.split(' ').next().unwrap()], "year": year.parse::<i64>().unwrap(), "doi": format!("10.1000/bcg.{}", i + 1) })
    }).collect()
}

/// Records found by citation searching go down PRISMA 2020's separate other-methods column:
/// sought, not retrieved, assessed and excluded on their own, then counted among the included.
#[test]
fn other_methods_have_their_own_prisma_column() {
    let f = Fixture::new();
    let records: Vec<Json> = bcg_records().into_iter().take(3).collect();
    f.run("review_records_add", json!({ "label": "MEDLINE", "kind": "database", "records": records }));
    let chased: Vec<Json> = bcg_records().into_iter().skip(3).take(4).collect();
    f.run("review_records_add", json!({ "label": "Citation searching", "kind": "citations", "records": chased }));
    let both = |row: &str, phase: &str, decision: &str, reason: Option<&str>| {
        for p in ["ann", "bob"] {
            f.run("review_decide", json!({ "rowId": row, "person": p, "phase": phase, "decision": decision, "reason": reason }));
        }
    };
    let db: Vec<String> = (1..=3).map(|i| f.row(&trial_title(i))).collect();
    let other: Vec<String> = (4..=7).map(|i| f.row(&trial_title(i))).collect();
    for row in db.iter().chain(&other[..3]) {
        both(row, "tiab", "in", None);
    }
    both(&other[3], "tiab", "out", None);
    for row in &db {
        both(row, "ft", "in", None);
    }
    f.run("review_records_retrieval", json!({ "rowId": other[0], "status": "notRetrieved" }));
    both(&other[1], "ft", "in", None);
    both(&other[2], "ft", "out", Some("design"));
    let p = f.run("review_prisma", json!({}));
    assert_eq!((p["identified"].as_u64(), p["identifiedOther"].as_u64()), (Some(3), Some(4)));
    assert_eq!((p["screened"].as_u64(), p["sought"].as_u64(), p["assessed"].as_u64()), (Some(3), Some(3), Some(3)), "the main column holds database records only: {p}");
    let o = &p["otherFlow"];
    assert_eq!((o["screenedOut"].as_u64(), o["sought"].as_u64(), o["notRetrieved"].as_u64(), o["assessed"].as_u64(), o["excludedFulltext"].as_u64(), o["included"].as_u64()), (Some(1), Some(3), Some(1), Some(2), Some(1), Some(1)), "{p}");
    assert_eq!(o["excludedReasons"], json!([["Not a controlled trial", 1]]));
    assert_eq!((p["included"].as_u64(), p["pending"].as_u64()), (Some(4), Some(0)));
}

#[test]
fn a_review_runs_from_search_to_documents() {
    let f = Fixture::new();
    // Two searches: MEDLINE finds all 13 trials and 2 off-topic records; Embase re-finds 5 of the trials.
    let mut medline = bcg_records();
    medline.push(json!({ "title": "Tuberculosis incidence in prisons", "authors": ["Novak"], "year": 2001 }));
    medline.push(json!({ "title": "Vaccine hesitancy survey", "authors": ["Ito"], "year": 2015 }));
    let report = f.run("review_records_add", json!({ "label": "MEDLINE", "kind": "database", "records": medline }));
    assert_eq!((report["found"].as_u64(), report["added"].as_u64(), report["duplicates"].as_u64()), (Some(15), Some(15), Some(0)));
    let embase: Vec<Json> = bcg_records().into_iter().take(5).collect();
    let report = f.run("review_records_add", json!({ "label": "Embase", "kind": "database", "records": embase }));
    assert_eq!((report["added"].as_u64(), report["duplicates"].as_u64()), (Some(0), Some(5)), "{report}");
    let first = f.records().into_iter().find(|r| r["cells"]["title"] == "BCG trial 1 (Aronson)" && r["cells"]["stage"] == "screening").unwrap();
    assert_eq!(first["cells"]["found"], json!(["s1", "s2"]), "the survivor is found by both searches");

    // Blind screening: two reviewers; the third reviewer is not on the team.
    let trials: Vec<String> = (1..=13).map(|i| f.row(&trial_title(i))).collect();
    let prison = f.row("Tuberculosis incidence in prisons");
    let survey = f.row("Vaccine hesitancy survey");
    for row in &trials {
        for p in ["ann", "bob"] {
            f.run("review_decide", json!({ "rowId": row, "person": p, "phase": "tiab", "decision": "in" }));
        }
    }
    let first = f.run("review_decide", json!({ "rowId": survey, "person": "ann", "phase": "tiab", "decision": "out" }));
    assert_eq!(first["state"], "pending");
    let both = f.run("review_decide", json!({ "rowId": survey, "person": "bob", "phase": "tiab", "decision": "out" }));
    assert_eq!((both["state"].as_str(), both["stage"].as_str()), (Some("agree"), Some("excluded")));
    f.run("review_decide", json!({ "rowId": prison, "person": "ann", "phase": "tiab", "decision": "in" }));
    let conflict = f.run("review_decide", json!({ "rowId": prison, "person": "bob", "phase": "tiab", "decision": "out" }));
    assert_eq!(conflict["state"], "conflict");
    assert!(f.fails("review_decide", json!({ "rowId": prison, "person": "eve", "phase": "tiab", "decision": "in" })).contains("not on this review's team"));
    assert!(f.fails("review_conflicts", json!({ "person": "ann" })).contains("lead or an arbiter"));
    let conflicts = f.run("review_conflicts", json!({ "person": "lead" }));
    assert_eq!(conflicts.as_array().unwrap().len(), 1);
    assert!(f.fails("review_resolve", json!({ "rowId": prison, "person": "ann", "phase": "tiab", "decision": "in" })).contains("Only the lead"));
    f.run("review_resolve", json!({ "rowId": prison, "person": "lead", "phase": "tiab", "decision": "in" }));
    // Full text: one not retrieved, the prison study excluded with a reason, the trials included.
    f.run("review_records_retrieval", json!({ "rowId": trials[12], "status": "notRetrieved" }));
    assert!(f.fails("review_resolve", json!({ "rowId": prison, "person": "lead", "phase": "ft", "decision": "out" })).contains("needs a reason"));
    for p in ["ann", "bob"] {
        f.run("review_decide", json!({ "rowId": prison, "person": p, "phase": "ft", "decision": "out", "reason": "design" }));
    }
    for row in &trials[..12] {
        for p in ["ann", "bob"] {
            f.run("review_decide", json!({ "rowId": row, "person": p, "phase": "ft", "decision": "in" }));
        }
    }
    // The audit trail names each reviewer.
    let history = f.run("review_history", json!({ "rowId": prison }));
    let who: Vec<(String, String)> = history.as_array().unwrap().iter().map(|h| (h["columnId"].as_str().unwrap().to_string(), h["actor"].as_str().unwrap_or("").to_string())).collect();
    assert!(who.contains(&("tiab".into(), "ann".into())) && who.contains(&("tiab".into(), "bob".into())) && who.contains(&("tiabFinal".into(), "lead".into())), "{who:?}");

    // PRISMA from the records database.
    let p = f.run("review_prisma", json!({}));
    assert_eq!(p["identified"], 20);
    assert_eq!(p["duplicates"], 5);
    assert_eq!(p["screened"], 15);
    assert_eq!(p["excludedScreening"], 1);
    assert_eq!(p["sought"], 14);
    assert_eq!(p["notRetrieved"], 1);
    assert_eq!(p["assessed"], 13);
    assert_eq!(p["excludedFulltext"], 1);
    assert_eq!(p["excludedReasons"], json!([["Not a controlled trial", 1]]));
    assert_eq!(p["included"], 12);
    assert_eq!(p["pending"], 0);
    assert_eq!(p["databases"][0]["count"], 15);
    assert_eq!(p["databases"][1]["count"], 5);

    // Extraction: included records become library sources with an extraction row each.
    let db = f.run("review_extraction_create", json!({}))["databaseId"].as_str().unwrap().to_string();
    assert_eq!(f.run("review_extraction_include", json!({}))["added"], 12);
    assert_eq!(f.run("review_extraction_include", json!({}))["added"], 0, "including again adds nothing");
    let store = f.store();
    let mut snapshot = store.database_snapshot_unresolved(&db).unwrap();
    let rows = snapshot.window(&Default::default(), 0, 100).unwrap().rows;
    let mut ops = Vec::new();
    for row in &rows {
        let source = store.source(&row.subject.as_ref().unwrap().id).unwrap().unwrap();
        let i = (1..=13).find(|i| source.title() == trial_title(*i)).unwrap();
        let (_, tpos, tneg, cpos, cneg, alloc) = BCG[i - 1];
        for (col, v) in [("e1", json!(tpos)), ("n1", json!(tpos + tneg)), ("e2", json!(cpos)), ("n2", json!(cpos + cneg)), ("design", json!(if alloc == "random" { "RCT" } else { "Other" }))] {
            ops.push(json!({ "type": "setCell", "rowId": row.id, "columnId": col, "value": v }));
        }
    }
    let rev = store.database(&db).unwrap().unwrap().revision;
    store.apply_database_ops(&db, rev, &serde_json::from_value::<Vec<key_store::databases::DatabaseOp>>(Json::Array(ops)).unwrap()).unwrap();
    let analyses = f.run("review_analysis_save", json!({ "analysis": { "label": "Tuberculosis", "database": db,
        "mapping": { "columns": { "e1": "e1", "n1": "n1", "e2": "e2", "n2": "n2" }, "subgroup": "design" }, "options": { "measure": "RR", "method": "reml" } } }));
    let analysis = analyses[0]["id"].as_str().unwrap().to_string();
    let result = f.run("review_analysis_run", json!({ "analysisId": analysis, "runner": "key" }))["result"].clone();
    assert_eq!(result["studies"].as_array().unwrap().len(), 12);
    assert_eq!(result["runner"], "key");
    assert_eq!(result["subgroups"].as_array().unwrap().len(), 2);

    // RoB 2: answers drive suggestions; an override needs a reason; the report cites the tool.
    let setup = f.run("review_rob_setup", json!({ "toolId": "rob2" }));
    assert_eq!(setup["added"], 12);
    let tool_ref = store.find_duplicates_for(&[key_store::duplicates::Work { doi: Some("10.1136/bmj.l4898".into()), title: Some("RoB 2: a revised tool for assessing risk of bias in randomised trials".into()), year: Some(2019), ..Default::default() }]).unwrap();
    assert!(!tool_ref[0].is_empty(), "the tool's paper is in the library for its citation token");
    let assessments = f.run("review_rob_assessments", json!({ "toolId": "rob2" }));
    let row = assessments[0]["rowId"].as_str().unwrap().to_string();
    let answer = |item: &str, value: &str| f.run("review_rob_answer", json!({ "toolId": "rob2", "rowId": row, "person": "ann", "item": item, "value": value }));
    answer("1.1", "Y");
    answer("1.2", "Y");
    let a = answer("1.3", "N");
    assert_eq!(a["domains"][0]["suggested"], "low");
    assert!(f.fails("review_rob_answer", json!({ "toolId": "rob2", "rowId": row, "person": "ann", "item": "2.3", "value": "Y" })).contains("not asked"));
    answer("2.1", "Y");
    let a = answer("2.2", "N");
    assert_eq!(a["domains"][1]["open"], json!(["2.3", "2.6"]), "2.3 is asked once 2.1 says yes");
    assert!(f.fails("review_rob_judge", json!({ "toolId": "rob2", "rowId": row, "person": "ann", "domain": "d1", "level": "high" })).contains("say why"));
    f.run("review_rob_judge", json!({ "toolId": "rob2", "rowId": row, "person": "ann", "domain": "d1", "level": "some", "reason": "Sequence generation unclear in the trial report", "support": "p. 3: \"allocated by lot\"" }));
    let a = f.run("review_rob_judge", json!({ "toolId": "rob2", "rowId": row, "person": "ann", "domain": "d1", "level": "low" }));
    assert_eq!(a["domains"][0]["judgement"], "low");
    // Answering 2.1 "N" makes 2.3 not asked: its answer (if any) clears.
    let report = f.run("review_rob_report", json!({ "toolId": "rob2" }));
    assert!(report["markdown"].as_str().unwrap().contains("[@sterne2019rob2]"));
    let history = f.run("review_history", json!({ "toolId": "rob2", "rowId": row }));
    assert!(history.as_array().unwrap().iter().any(|h| h["columnId"] == "d1.reason" && h["actor"] == "ann"));

    // Outputs for documents.
    let svg = f.run("review_output_render", json!({ "output": { "kind": "prisma" }, "target": "docx" }));
    assert!(svg["html"].as_str().unwrap().contains("data:image/svg+xml;base64,"));
    assert!(svg["figure"]["svg"].as_str().unwrap().contains("Studies included in review (n = 12)"));
    assert_eq!(svg["bookmark"], "_KeyReview_prisma");
    let docs = f.run("review_output_render", json!({ "output": { "kind": "prisma" }, "target": "googleDocs" }));
    assert_eq!(docs["figure"]["format"], "png", "Google Docs gets PNG");
    let tikz = f.run("review_output_insert", json!({ "output": { "id": "prisma", "kind": "prisma", "latex": "tikz" }, "target": "latex" }));
    let latex = tikz["latex"].as_str().unwrap().to_string();
    assert!(latex.contains("\\begin{tikzpicture}") && latex.contains("Studies included in review (n = 12)"));
    assert_eq!(tikz["preamble"][1], "\\usetikzlibrary{positioning,arrows.meta,calc}");
    let table = f.run("review_output_insert", json!({ "output": { "id": "studies", "kind": "studyTable", "columns": [
        { "source": "records", "column": "year" }, { "source": format!("extraction:{db}"), "column": "design" }, { "source": "rob:rob2", "column": "d1.judgement", "label": "Randomization" }] }, "target": "latex" }));
    let table_latex = table["latex"].as_str().unwrap().to_string();
    assert!(table_latex.contains("\\textbf{Randomization}") && table_latex.contains("Aronson 1948 & 1948 & RCT & Low risk"), "{table_latex}");
    let forest = f.run("review_output_render", json!({ "output": { "kind": "forest", "analysisId": analysis, "format": "png" }, "target": "note" }));
    assert!(forest["figure"]["pngBase64"].as_str().unwrap().starts_with("iVBOR"));
    let snippet = f.run("review_output_snippet", json!({ "section": "results.selection" }));
    assert!(snippet["text"].as_str().unwrap().contains("Twelve") || snippet["text"].as_str().unwrap().contains("12 studies were included"));
    // Refresh: a LaTeX document with both outputs; another trial gets included; refresh replaces them.
    let document = format!("\\section{{Results}}\n{latex}\nText.\n{table_latex}");
    f.run("review_decide", json!({ "rowId": trials[12], "person": "ann", "phase": "ft", "decision": "in" }));
    f.run("review_decide", json!({ "rowId": trials[12], "person": "bob", "phase": "ft", "decision": "in" }));
    let refreshed = f.run("review_output_refresh", json!({ "document": document, "target": "latex" }));
    let after = refreshed["document"].as_str().unwrap();
    assert_eq!(refreshed["refreshed"], json!(["prisma", "studies"]));
    assert!(after.contains("Studies included in review (n = 13)") && after.starts_with("\\section{Results}\n") && after.contains("\nText.\n"));
    assert_eq!(after.matches("\\begin{tikzpicture}").count(), 1);
    // A linked Markdown file: the engine writes the PRISMA figure beside it and the block into it;
    // inserting again replaces the block, and the file is recorded where the output went.
    let dir = tempfile::tempdir().unwrap();
    let md = dir.path().join("paper.md");
    std::fs::write(&md, "# Results\n").unwrap();
    let args = json!({ "output": { "id": "prisma", "kind": "prisma" }, "target": "file", "path": md });
    let first = f.run("review_output_insert", args.clone());
    assert_eq!((first["target"].clone(), first["placed"]["replaced"].clone()), (json!("file"), json!(false)));
    assert!(dir.path().join("prisma.svg").exists());
    assert_eq!(f.run("review_output_insert", args)["placed"]["replaced"], true);
    let text = std::fs::read_to_string(&md).unwrap();
    assert_eq!(text.matches("![PRISMA 2020 flow diagram](prisma.svg)").count(), 1, "{text}");
    assert!(f.fails("review_output_insert", json!({ "output": { "kind": "prisma" }, "target": "file" })).contains("path"));

    // Key Cite in LibreOffice or Word: insert queues the output in the outbox, which the add-in
    // reads (rendered again for its app); other targets and older inserts stay out.
    let before = f.run("review_output_outbox", json!({ "target": "libreOffice" }))["now"].as_i64().unwrap();
    std::thread::sleep(std::time::Duration::from_millis(5));
    f.run("review_output_insert", json!({ "output": { "id": "prisma", "kind": "prisma" }, "target": "libreOffice" }));
    let outbox = f.run("review_output_outbox", json!({ "target": "libreOffice", "after": before }));
    let items = outbox["items"].as_array().unwrap();
    assert_eq!(items.len(), 1, "{outbox}");
    assert_eq!((items[0]["outputId"].clone(), items[0]["reviewId"].clone()), (json!("prisma"), json!(f.id)));
    assert_eq!(items[0]["payload"]["target"], "libreOffice");
    assert_eq!(items[0]["payload"]["marker"], format!("key-review:{}/prisma", f.id));
    assert!(items[0]["payload"]["html"].as_str().unwrap().contains("data:image/svg+xml;base64,"));
    assert_eq!(f.run("review_output_outbox", json!({ "target": "wordDesktop", "after": before }))["items"], json!([]));
    let later = outbox["now"].as_i64().unwrap() + 1;
    assert_eq!(f.run("review_output_outbox", json!({ "target": "libreOffice", "after": later }))["items"], json!([]));
    assert!(f.fails("review_output_outbox", json!({ "target": "docx" })).contains("wordDesktop or libreOffice"));
}

/// The generated R script against the user's R (metafor), in a renv project prepared offline
/// from the user's library, under the sandbox. Skipped (and said) when R or its packages are missing.
#[test]
fn r_runner_matches_key_on_dat_bcg() {
    use crate::analysis::process::LocalProcess;
    use crate::analysis::runtime::{self, Jobs};
    use crate::analysis::{Runner, RunnerKind, key::KeyRunner, key::tests::bcg_input, project::Project};
    let rt = runtime::detect(RunnerKind::R);
    if !rt.found || !["metafor", "jsonlite", "renv"].iter().all(|p| rt.has(p)) {
        eprintln!("SKIPPED r_runner_matches_key_on_dat_bcg: R with metafor, jsonlite and renv is not installed ({rt:?})");
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let project = Project::new(dir.path(), "BCG");
    let input = bcg_input("RR", "reml");
    let jobs = Jobs::new(std::sync::Arc::new(LocalProcess::new()));
    let plan = runtime::plan(&rt);
    assert!(!plan.network, "everything is in the user's library: no download");
    let prepared = jobs.wait(&runtime::start_prepare(&jobs, &project, &input, &rt, &plan).unwrap()).unwrap();
    assert!(prepared.ok, "{prepared:?}");
    assert!(project.root.join("r/renv.lock").is_file() && std::fs::read_to_string(project.root.join("r/renv.lock")).unwrap().contains("\"metafor\""));
    let run = jobs.wait(&runtime::start_run(&jobs, &project, &input, &rt).unwrap()).unwrap();
    assert!(run.ok, "{run:?}");
    let r = run.result.unwrap();
    let k = KeyRunner.run(&input).unwrap();
    assert_eq!(r.runner, RunnerKind::R);
    assert!(r.engine.starts_with("metafor"));
    for (a, b, what) in [(r.pooled.estimate, k.pooled.estimate, "estimate"), (r.pooled.se, k.pooled.se, "se"), (r.heterogeneity.tau2, k.heterogeneity.tau2, "tau2"), (r.heterogeneity.i2, k.heterogeneity.i2, "I2"), (r.egger.as_ref().unwrap().p, k.egger.as_ref().unwrap().p, "Egger p"), (r.subgroup_test.as_ref().unwrap().statistic, k.subgroup_test.as_ref().unwrap().statistic, "subgroup Q")] {
        assert!((a - b).abs() < 1e-4, "{what}: R {a} vs Key {b}");
    }
    assert_eq!(r.leave_one_out.len(), 13);
    assert!(r.log.as_deref().is_some_and(|l| l.starts_with("logs/r-")));
    assert!(r.script_hash.is_some());
}

/// The generated Python script (PyMARE) in a uv environment the runner prepares, pinned in
/// requirements.lock, against Key on dat.bcg (which matches metafor). Installing PyMARE needs
/// PyPI once; `KEY_REVIEW_UV_CACHE` points uv at a shared cache so later runs reuse it. Skipped
/// (and said) when uv or Python is missing.
#[test]
fn python_runner_matches_key_on_dat_bcg() {
    use crate::analysis::process::LocalProcess;
    use crate::analysis::runtime::{self, Jobs};
    use crate::analysis::{Runner, RunnerKind, key::KeyRunner, key::tests::bcg_input, project::Project};
    let rt = runtime::detect(RunnerKind::Python);
    if !rt.found || rt.manager.is_none() {
        eprintln!("SKIPPED python_runner_matches_key_on_dat_bcg: uv and Python are not installed ({rt:?})");
        return;
    }
    if std::env::var_os("KEY_REVIEW_UV_CACHE").is_none() {
        if let Some(home) = std::env::var_os("HOME") {
            // SAFETY: set before any thread of this test reads the environment.
            unsafe { std::env::set_var("KEY_REVIEW_UV_CACHE", std::path::PathBuf::from(home).join(".cache/uv")) };
        }
    }
    let dir = tempfile::tempdir().unwrap();
    let project = Project::new(dir.path(), "BCG");
    let jobs = Jobs::new(std::sync::Arc::new(LocalProcess::new()));
    for method in ["reml", "dl", "fe"] {
        let input = bcg_input("RR", method);
        let plan = runtime::plan(&rt);
        if !runtime::prepared(&project, RunnerKind::Python) {
            let prepared = jobs.wait(&runtime::start_prepare(&jobs, &project, &input, &rt, &plan).unwrap()).unwrap();
            assert!(prepared.ok, "{prepared:?}");
            assert!(std::fs::read_to_string(project.root.join("python/requirements.lock")).unwrap().contains("pymare=="));
        }
        let run = jobs.wait(&runtime::start_run(&jobs, &project, &input, &rt).unwrap()).unwrap();
        assert!(run.ok, "{method}: {run:?}");
        let p = run.result.unwrap();
        let k = KeyRunner.run(&input).unwrap();
        assert!(p.engine.starts_with("PyMARE"));
        for (a, b, what) in [(p.pooled.estimate, k.pooled.estimate, "estimate"), (p.pooled.se, k.pooled.se, "se"), (p.heterogeneity.tau2, k.heterogeneity.tau2, "tau2"), (p.heterogeneity.i2, k.heterogeneity.i2, "I2"), (p.heterogeneity.q, k.heterogeneity.q, "Q")] {
            assert!((a - b).abs() < 1e-4, "{method} {what}: Python {a} vs Key {b}");
        }
    }
}

/// The TikZ PRISMA compiles with pdflatex (skipped when TeX is not installed).
#[test]
fn prisma_tikz_compiles() {
    let Some(pdflatex) = crate::analysis::process::which("pdflatex").or_else(|| Some(std::path::PathBuf::from("/Library/TeX/texbin/pdflatex")).filter(|p| p.is_file())) else {
        eprintln!("SKIPPED prisma_tikz_compiles: pdflatex is not installed");
        return;
    };
    for sample in [crate::outputs::prisma::tests::sample(), crate::outputs::prisma::tests::sample_other()] {
        let t = crate::outputs::prisma::tikz(&sample, "key-review:t/prisma");
        let dir = tempfile::tempdir().unwrap();
        let doc = format!("\\documentclass{{article}}\n{}\n\\begin{{document}}\n{}\\end{{document}}\n", t.preamble.join("\n"), t.body.replace("[@page2021prisma]", "(Page et al. 2021)"));
        std::fs::write(dir.path().join("p.tex"), doc).unwrap();
        let out = std::process::Command::new(&pdflatex).args(["-interaction=nonstopmode", "-halt-on-error", "p.tex"]).current_dir(dir.path()).output().unwrap();
        assert!(out.status.success() && dir.path().join("p.pdf").is_file(), "{}", String::from_utf8_lossy(&out.stdout));
    }
}

/// Writes every figure as SVG and PNG to `$KEY_REVIEW_SPECIMENS` for a visual check
/// (`cargo test --lib specimens -- --ignored`).
#[test]
#[ignore]
fn specimens() {
    use crate::analysis::{Runner, key::{KeyRunner, tests::bcg_input}};
    use crate::outputs::{figures, png, prisma};
    let Ok(dir) = std::env::var("KEY_REVIEW_SPECIMENS") else { return };
    let dir = std::path::PathBuf::from(dir);
    std::fs::create_dir_all(&dir).unwrap();
    let r = KeyRunner.run(&bcg_input("RR", "reml")).unwrap();
    let tool = crate::rob::tool("rob2").unwrap();
    let levels = ["low", "some", "high"];
    let assessments: Vec<_> = (0..8).map(|i| {
        let mut cells = serde_json::Map::new();
        cells.insert("study".into(), json!(format!("{} {}", ["Aronson", "Ferguson", "Rosenthal", "Hart", "Frimodt-Moller", "Stein", "Vandiviere", "TPT Madras"][i], 1948 + i * 3)));
        for d in 0..5 {
            cells.insert(format!("d{}.judgement", d + 1), json!(levels[(i * 7 + d * 3) % 5 % 3]));
        }
        cells.insert("overall.judgement".into(), json!(levels[i % 3]));
        crate::rob::db::assessment(&tool, &format!("r{i}"), &cells, None)
    }).collect();
    let p = prisma::tests::sample();
    for (name, svg) in [
        ("forest", figures::forest(&r, "BCG vaccine and tuberculosis")),
        ("funnel", figures::funnel(&r, "BCG vaccine and tuberculosis")),
        ("prisma", prisma::svg(&p)),
        ("rob-traffic", figures::rob_traffic(&tool, &assessments)),
        ("rob-summary", figures::rob_summary(&tool, &assessments)),
        ("coverage", figures::coverage(&p)),
    ] {
        let text = svg.finish();
        std::fs::write(dir.join(format!("{name}.svg")), &text).unwrap();
        std::fs::write(dir.join(format!("{name}.png")), png::render(&text, 2.0).unwrap()).unwrap();
    }
}
