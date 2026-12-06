//! org.key.review in a workspace host: the `review.*` typed actions (manifest.json) as host
//! commands (`review_*`), over the workspace's store and the seams the host lends:
//!
//! - `library.databases`: create the review's databases and write to them (views refresh,
//!   `database.changed` fires; audited columns record the actor);
//! - `literature.runs`: a database search run's results, to import as records.
use crate::analysis::process::LocalProcess;
use crate::analysis::project::Project;
use crate::analysis::runtime::{self, Jobs};
use crate::analysis::{AnalysisInput, AnalysisResult, Runner, RunnerKind, grade, key::KeyRunner};
use crate::dbs::{Databases, SeamDatabases, StoreDatabases};
use crate::outputs::insert::{self, Payload, Target};
use crate::outputs::{Figure, ImageFormat, figures, prisma as prisma_out, snippets, tables};
use crate::records::{self, Candidate, Phase};
use crate::spec::{AnalysisSpec, Person, Protocol, ReviewSpec, Search, Specs};
use crate::{extraction, prisma, rob};
use key_plugin::{Host, Instance, Service, arg};
use serde_json::{Value as Json, json};
use std::path::PathBuf;
use std::sync::Arc;

pub struct Review {
    dbs: Arc<dyn Databases>,
    runs: Option<Service>,
    workspace: PathBuf,
    jobs: Jobs,
    /// The ported features (src/port): their state is projected from these databases.
    /// Leaked once per host: citation-chasing jobs outlive a command.
    classic: &'static crate::port::Reviews,
    library: crate::port::host::Library,
}

impl Review {
    pub fn start(host: &Host) -> Result<Arc<dyn Instance>, String> {
        let dbs: Arc<dyn Databases> = match host.service("library.databases") {
            Some(seam) => Arc::new(SeamDatabases { store: host.store.clone(), seam }),
            None => Arc::new(StoreDatabases(host.store.clone())),
        };
        // The store lives in the workspace's `.key` folder once it is set up; analysis
        // projects belong in the workspace itself, where the user sees them.
        let root = host.store.root();
        let workspace = if root.file_name().is_some_and(|n| n == ".key") { root.parent().unwrap_or(root) } else { root }.to_path_buf();
        let classic: &'static crate::port::Reviews = Box::leak(Box::new(crate::port::Reviews::over(dbs.clone())?));
        Ok(Arc::new(Review { dbs, runs: host.service("literature.runs"), workspace, jobs: Jobs::new(Arc::new(LocalProcess::new())).with_ledger(host.service("scheduler.jobs")).with_events(host.service("library.events")), classic, library: crate::port::host::Library::new(host) }))
    }

    /// For tests and tools: a review engine straight over a store, with its own workspace folder.
    pub fn over(store: key_store::Store, workspace: PathBuf) -> Self {
        let dbs: Arc<dyn Databases> = Arc::new(StoreDatabases(store.clone()));
        let classic: &'static crate::port::Reviews = Box::leak(Box::new(crate::port::Reviews::over(dbs.clone()).expect("the review engine's state")));
        Review { dbs, runs: None, workspace, jobs: Jobs::new(Arc::new(LocalProcess::new())), classic, library: crate::port::host::Library::none(store) }
    }

    /// The ported features' store (tests).
    pub fn classic(&self) -> &'static crate::port::Reviews {
        self.classic
    }

    fn specs(&self) -> Specs<'_> {
        Specs(self.dbs.store())
    }

    fn spec(&self, args: &Json) -> Result<ReviewSpec, String> {
        self.specs().get(&arg::<String>(args, "reviewId")?)
    }

    fn analysis(&self, spec: &ReviewSpec, args: &Json) -> Result<(AnalysisSpec, AnalysisInput), String> {
        let id: String = arg(args, "analysisId")?;
        let a = spec.analyses.iter().find(|a| a.id == id).cloned().ok_or_else(|| format!("No analysis {id}"))?;
        let input = extraction::export(self.dbs.as_ref(), &a.database, &a.mapping, a.options.clone(), &a.label)?;
        let input = AnalysisInput { id: a.id.clone(), ..input };
        Ok((a, input))
    }

    fn project(&self, spec: &ReviewSpec, analysis: &AnalysisSpec) -> Project {
        Project { root: Project::new(&self.workspace, &spec.title).root.join(crate::analysis::project::slug(&analysis.label)) }
    }

    fn result(&self, spec: &ReviewSpec, args: &Json) -> Result<AnalysisResult, String> {
        let (a, input) = self.analysis(spec, args)?;
        let runner = RunnerKind::parse(&arg::<Option<String>>(args, "runner")?.unwrap_or_else(|| "key".into()))?;
        match runner {
            RunnerKind::Key => KeyRunner.run(&input),
            kind => self.project(spec, &a).read_result(kind),
        }
    }

    fn format(args: &Json, target: Option<Target>) -> Result<ImageFormat, String> {
        Ok(match arg::<Option<String>>(args, "format")?.as_deref() {
            Some("png") => ImageFormat::Png,
            Some("svg") => ImageFormat::Svg,
            None if target.is_some_and(|t| !t.takes_svg()) => ImageFormat::Png,
            None => ImageFormat::Svg,
            Some(other) => return Err(format!("Figures are svg or png, not {other}")),
        })
    }

    fn figure(svg: crate::outputs::svg::Svg, alt: String, args: &Json, target: Option<Target>) -> Result<Figure, String> {
        let scale = arg::<Option<f32>>(args, "scale")?.unwrap_or(2.0);
        Figure::from_svg(svg, alt, Self::format(args, target)?, scale)
    }

    fn assessments(&self, spec: &ReviewSpec, tool: &rob::Tool) -> Result<Vec<rob::db::Assessment>, String> {
        rob::db::all(self.dbs.as_ref(), spec, tool)
    }

    /// One output, rendered for a target: the payload an editor inserts.
    fn output(&self, spec: &ReviewSpec, output: &Json, target: Target) -> Result<Payload, String> {
        let kind = output["kind"].as_str().ok_or("Name the output's kind")?;
        let id = output["id"].as_str().map(str::to_string).unwrap_or_else(|| kind.to_string());
        let marker = insert::marker(&spec.id, &id);
        let link = insert::link(&spec.id, &id);
        let mut payload = Payload { target, marker: marker.clone(), bookmark: insert::bookmark(&id), link: link.clone(), ..Default::default() };
        let latex_target = target == Target::Latex;
        let figure = |payload: &mut Payload, fig: Figure, caption: &str, stem: &str| {
            if latex_target {
                let svg_file = fig.format == ImageFormat::Svg;
                let l = prisma_out::latex_figure(stem, svg_file, &marker);
                let body = l.body.replace("PRISMA 2020 flow diagram [@page2021prisma].", caption).replace("fig:prisma", &format!("fig:{stem}"));
                payload.latex = Some(insert::wrap_latex(&marker, &body));
                payload.preamble = l.preamble;
                payload.file_name = l.file;
            } else {
                payload.html = Some(insert::wrap_html(&marker, &link, &insert::figure_html(&fig, caption)));
            }
            payload.figure = Some(fig);
        };
        let table = |payload: &mut Payload, t: tables::Table, label: &str| {
            if latex_target {
                payload.latex = Some(insert::wrap_latex(&marker, &t.latex(&marker, label)));
                payload.preamble = vec!["\\usepackage{booktabs}".into()];
            } else {
                payload.html = Some(insert::wrap_html(&marker, &link, &t.html(&marker)));
            }
            payload.text = Some(t.markdown());
        };
        match kind {
            "prisma" => {
                let counts = prisma::counts(self.dbs.as_ref(), spec)?;
                payload.citations = vec!["page2021prisma".into()];
                if latex_target && output["latex"].as_str() == Some("tikz") {
                    let t = prisma_out::tikz(&counts, &marker);
                    payload.latex = Some(insert::wrap_latex(&marker, &t.body));
                    payload.preamble = t.preamble;
                } else {
                    let fig = Self::figure(prisma_out::svg(&counts), "PRISMA 2020 flow diagram".into(), output, Some(target))?;
                    figure(&mut payload, fig, "PRISMA 2020 flow diagram [@page2021prisma].", "prisma-flow");
                }
            }
            "studyTable" => {
                let columns: Vec<tables::TableColumn> = serde_json::from_value(output.get("columns").cloned().unwrap_or(json!([]))).map_err(|e| e.to_string())?;
                let t = tables::study_characteristics(self.dbs.as_ref(), spec, &columns, output["caption"].as_str().unwrap_or(""))?;
                table(&mut payload, t, "tab:studies");
            }
            "coverage" => {
                let counts = prisma::counts(self.dbs.as_ref(), spec)?;
                if output["as"].as_str() == Some("table") {
                    table(&mut payload, tables::coverage(&counts), "tab:coverage");
                } else {
                    let fig = Self::figure(figures::coverage(&counts), "Full-text retrieval coverage".into(), output, Some(target))?;
                    figure(&mut payload, fig, "Full-text retrieval coverage.", "fulltext-coverage");
                }
            }
            "rob" => {
                let tool = rob::classic::review_tool(spec, output["toolId"].as_str().ok_or("Name the tool")?)?;
                let assessments = self.assessments(spec, &tool)?;
                payload.citations = Some(tool.citation.key().to_string()).filter(|k| !k.is_empty()).into_iter().collect();
                match output["as"].as_str().unwrap_or("traffic") {
                    "report" => {
                        let r = rob::report::report(&tool, &assessments, output["detail"].as_bool().unwrap_or(false));
                        payload.html = Some(insert::wrap_html(&marker, &link, &r.html));
                        payload.text = Some(r.markdown.clone());
                        if latex_target {
                            payload.latex = Some(insert::wrap_latex(&marker, &snippets::to_latex(&r.markdown)));
                        }
                    }
                    how => {
                        let svg = if how == "summary" { figures::rob_summary(&tool, &assessments) } else { figures::rob_traffic(&tool, &assessments) };
                        let caption = format!("Risk of bias ({}) {}.", tool.name, tool.citation.token);
                        let fig = Self::figure(svg, caption.clone(), output, Some(target))?;
                        figure(&mut payload, fig, &caption, &format!("rob-{}-{how}", tool.id));
                    }
                }
            }
            "forest" | "funnel" => {
                let result = self.result(spec, output)?;
                let label = spec.analyses.iter().find(|a| Some(a.id.as_str()) == output["analysisId"].as_str()).map(|a| a.label.clone()).unwrap_or_default();
                let svg = if kind == "forest" { figures::forest(&result, &label) } else { figures::funnel(&result, &label) };
                let caption = format!("{} plot: {label}.", if kind == "forest" { "Forest" } else { "Funnel" });
                let fig = Self::figure(svg, caption.clone(), output, Some(target))?;
                figure(&mut payload, fig, &caption, &format!("{kind}-{}", crate::analysis::project::slug(&label)));
            }
            "sof" => {
                let rows = self.sof_rows(spec, output)?;
                payload.citations = vec!["guyatt2008grade".into()];
                table(&mut payload, tables::summary_of_findings(&rows, output["caption"].as_str().unwrap_or("")), "tab:sof");
            }
            "snippet" => {
                let s = self.snippet(spec, output["section"].as_str().ok_or("Name the snippet's section")?)?;
                payload.citations = s.citations.clone();
                payload.html = Some(insert::wrap_html(&marker, &link, &s.html));
                payload.latex = latex_target.then(|| insert::wrap_latex(&marker, &s.latex));
                payload.text = Some(s.text);
            }
            other => return Err(format!("Unknown output {other}: prisma, studyTable, coverage, rob, forest, funnel, sof, snippet")),
        }
        Ok(payload)
    }

    fn sof_rows(&self, spec: &ReviewSpec, args: &Json) -> Result<Vec<grade::SofRow>, String> {
        let ratings: Vec<(String, grade::Rating)> = serde_json::from_value(args.get("ratings").cloned().unwrap_or(json!([]))).map_err(|e| format!("ratings: [[analysisId, rating]…]: {e}"))?;
        ratings
            .iter()
            .map(|(analysis, rating)| {
                let mut a = args.clone();
                a["analysisId"] = json!(analysis);
                let result = self.result(spec, &a)?;
                let (_, input) = self.analysis(spec, &a)?;
                let participants: f64 = input.studies.iter().filter_map(|s| Some(s.n1? + s.n2?)).sum();
                grade::sof_row(&result, rating, (participants > 0.0).then_some(participants))
            })
            .collect()
    }

    fn snippet(&self, spec: &ReviewSpec, section: &str) -> Result<snippets::Snippet, String> {
        let counts = prisma::counts(self.dbs.as_ref(), spec)?;
        let tools: Vec<rob::Tool> = spec.databases.rob.keys().filter_map(|id| rob::classic::review_tool(spec, id).ok()).collect();
        let mut with = Vec::new();
        for t in &tools {
            with.push((t, self.assessments(spec, t)?));
        }
        let results: Vec<(String, AnalysisResult)> = spec.analyses.iter().filter_map(|a| self.result(spec, &json!({ "analysisId": a.id })).ok().map(|r| (a.label.clone(), r))).collect();
        let inputs = snippets::Inputs { spec: Some(spec), prisma: Some(&counts), tools: with, analyses: results.iter().map(|(l, r)| (l.as_str(), r)).collect(), sof: Vec::new() };
        let s = snippets::snippet(section, &inputs)?;
        for key in &s.citations {
            self.ensure_method_reference(key)?;
        }
        Ok(s)
    }

    /// Adds a cited methods paper to the library once, so its token resolves.
    fn ensure_method_reference(&self, key: &str) -> Result<(), String> {
        if let Some(csl) = insert::method_references().into_iter().find(|c| c["id"] == key) {
            let tool = rob::Tool { citation: rob::Citation { token: format!("[@{key}]"), reference: String::new(), csl }, ..Default::default() };
            rob::db::ensure_reference(self.dbs.store(), &tool)?;
        }
        Ok(())
    }

    pub fn run(&self, command: &str, a: &Json) -> Result<Json, String> {
        let dbs = self.dbs.as_ref();
        Ok(match command {
            "review_list" => json!(self.specs().list()?),
            "review_create" => {
                let mut spec = ReviewSpec { id: format!("rv_{}", key_store::new_id()), title: arg(a, "title")?, created_at: now(), ..Default::default() };
                spec.team = arg::<Option<Vec<Person>>>(a, "team")?.unwrap_or_default();
                if spec.team.is_empty() {
                    spec.team.push(Person { id: "p1".into(), name: arg::<Option<String>>(a, "ownerName")?.unwrap_or_else(|| "Lead".into()), role: "lead".into(), ..Default::default() });
                }
                if let Some(protocol) = arg::<Option<Protocol>>(a, "protocol")? {
                    spec.protocol = protocol;
                }
                records::create(dbs, &mut spec)?;
                self.specs().save(&spec)?;
                json!(spec)
            }
            // The shell's restore of a saved review tab asks by `id` (main's ENTITY_COMMAND).
            "review_get" => json!(match a.get("reviewId").or_else(|| a.get("id")).and_then(Json::as_str) {
                Some(id) => self.specs().get(id)?,
                None => self.spec(a)?,
            }),
            "review_update" => {
                let id: String = arg(a, "reviewId")?;
                let (spec, _) = self.specs().update(&id, |s| {
                    if let Some(t) = arg::<Option<String>>(a, "title")? {
                        s.title = t;
                    }
                    if let Some(t) = arg::<Option<Vec<Person>>>(a, "team")? {
                        s.team = t;
                    }
                    if let Some(p) = arg::<Option<Protocol>>(a, "protocol")? {
                        s.protocol = p;
                    }
                    Ok(())
                })?;
                records::sync_schema(dbs, &spec)?;
                json!(spec)
            }
            "review_delete" => {
                let id: String = arg(a, "reviewId")?;
                crate::port::journal::delete(dbs.store(), &id)?;
                json!({ "deleted": self.specs().delete(&id)? })
            }
            // Review v1's assessments had no v2 data to move (there were no v1 reviews): kept as
            // an action so callers still get an answer.
            // A record folded into another as its duplicate, unfolded: the two are marked
            // distinct and the record is screened again on its own.
            "review_duplicates_unfold" => {
                let id: String = arg(a, "reviewId")?;
                let row: String = arg(a, "rowId")?;
                let spec = self.spec(a)?;
                let person = arg::<Option<String>>(a, "person")?.or_else(|| spec.arbiters().into_iter().next()).ok_or("Name who unfolds it")?;
                let of = self.classic.read(&id, |s, _| Ok(s.record(&row).and_then(|r| r.dup_of.clone())))?.ok_or("This record is not folded into another")?;
                self.classic.resolve_pair(&id, &row, &of, "distinct", None, &person)?;
                json!({ "rowId": row, "unfolded": of })
            }
            "review_rob_migrate" => json!({ "migrated": 0, "message": "Nothing to migrate: every risk-of-bias assessment is already in the review's risk-of-bias databases." }),
            "review_search_import" => {
                let id: String = arg(a, "reviewId")?;
                let run_id: String = arg(a, "runId")?;
                let runs = self.runs.as_ref().ok_or("This host has no literature search")?;
                let mut records = Vec::new();
                let mut offset = 0;
                let mut meta;
                loop {
                    let page = runs("results", &json!({ "runId": run_id, "dedupe": true, "offset": offset, "limit": 2000 })).map_err(|e| e.message)?;
                    let batch = page["records"].as_array().cloned().unwrap_or_default();
                    offset += batch.len();
                    records.extend(batch.iter().map(Candidate::from_run));
                    let total = page["listed"].as_u64().or(page["total"].as_u64()).unwrap_or(0) as usize;
                    meta = page;
                    if batch.is_empty() || offset >= total {
                        break;
                    }
                }
                let search = Search { label: arg::<Option<String>>(a, "label")?.or_else(|| meta["label"].as_str().map(str::to_string)).unwrap_or_default(), kind: "database".into(), run_id: Some(run_id), query: meta["query"].as_str().unwrap_or("").into(), at: now(), ..Default::default() };
                let (_, report) = self.specs().update(&id, |s| records::add(dbs, s, search, &records))?;
                json!(report)
            }
            "review_records_add" => {
                let id: String = arg(a, "reviewId")?;
                let records: Vec<Candidate> = arg(a, "records")?;
                let search = Search { label: arg::<Option<String>>(a, "label")?.unwrap_or_default(), kind: arg::<Option<String>>(a, "kind")?.unwrap_or_else(|| "other".into()), query: arg::<Option<String>>(a, "query")?.unwrap_or_default(), at: now(), ..Default::default() };
                let (_, report) = self.specs().update(&id, |s| records::add(dbs, s, search, &records))?;
                json!(report)
            }
            "review_records_add_from_library" => {
                let id: String = arg(a, "reviewId")?;
                let ids: Vec<String> = arg(a, "sourceIds")?;
                let store = dbs.store();
                let mut candidates = Vec::new();
                for source in ids {
                    let s = store.source(&source)?.ok_or_else(|| format!("No source {source}"))?;
                    let f = |k: &str| s.fields.get(k).and_then(Json::as_str).unwrap_or("").to_string();
                    candidates.push(Candidate {
                        title: s.title().to_string(),
                        authors: s.creators.iter().map(|c| c.display()).collect(),
                        year: s.fields.get("year").and_then(Json::as_i64),
                        venue: f("containerTitle"),
                        doi: f("doi"),
                        abstract_text: f("abstract"),
                        library_id: Some(source.clone()),
                        ..Default::default()
                    });
                }
                let search = Search { label: arg::<Option<String>>(a, "label")?.unwrap_or_else(|| "Library".into()), kind: "library".into(), at: now(), ..Default::default() };
                let (_, report) = self.specs().update(&id, |s| records::add(dbs, s, search, &candidates))?;
                json!(report)
            }
            "review_decide" => {
                let spec = self.spec(a)?;
                let phase: Phase = arg(a, "phase")?;
                json!(records::decide(dbs, &spec, &arg::<String>(a, "rowId")?, &arg::<String>(a, "person")?, phase, arg::<Option<String>>(a, "decision")?.as_deref(), arg::<Option<String>>(a, "reason")?.as_deref())?)
            }
            "review_resolve" => {
                let spec = self.spec(a)?;
                let phase: Phase = arg(a, "phase")?;
                json!(records::resolve(dbs, &spec, &arg::<String>(a, "rowId")?, &arg::<String>(a, "person")?, phase, &arg::<String>(a, "decision")?, arg::<Option<String>>(a, "reason")?.as_deref())?)
            }
            "review_conflicts" => {
                let spec = self.spec(a)?;
                json!(records::conflicts(dbs, &spec, &arg::<String>(a, "person")?)?)
            }
            "review_records_retrieval" => {
                let spec = self.spec(a)?;
                records::retrieval(dbs, &spec, &arg::<String>(a, "rowId")?, &arg::<String>(a, "status")?)?;
                Json::Null
            }
            "review_history" => {
                let spec = self.spec(a)?;
                let db = match arg::<Option<String>>(a, "toolId")? {
                    Some(tool) => spec.databases.rob.get(&tool).cloned().ok_or_else(|| format!("{tool} is not set up"))?,
                    None => spec.databases.records.clone(),
                };
                // Its cells' changes (rows coming and going are the audit trail's, not this list's).
                let history = dbs.store().database_cell_history(&db, arg::<Option<String>>(a, "rowId")?.as_deref(), None)?;
                json!(history.into_iter().filter(|h| h.column_id != key_store::databases::ROW_HISTORY).collect::<Vec<_>>())
            }
            "review_prisma" => json!(prisma::counts(dbs, &self.spec(a)?)?),
            "review_extraction_create" => {
                let id: String = arg(a, "reviewId")?;
                let fields = arg::<Option<Vec<extraction::Field>>>(a, "fields")?.unwrap_or_else(extraction::default_form);
                let title = arg::<Option<String>>(a, "title")?.unwrap_or_default();
                let (_, db) = self.specs().update(&id, |s| extraction::create(dbs, s, &title, &fields))?;
                json!({ "databaseId": db })
            }
            "review_extraction_include" => json!({ "added": extraction::include(dbs, &self.spec(a)?)? }),
            "review_analysis_save" => {
                let id: String = arg(a, "reviewId")?;
                let mut analysis: AnalysisSpec = arg(a, "analysis")?;
                analysis.options.meta()?;
                let (spec, _) = self.specs().update(&id, |s| {
                    if !s.databases.extraction.contains(&analysis.database) {
                        return Err("The analysis reads one of the review's extraction databases".into());
                    }
                    if analysis.id.is_empty() {
                        analysis.id = format!("a{}", s.analyses.len() + 1);
                    }
                    s.analyses.retain(|x| x.id != analysis.id);
                    s.analyses.push(analysis.clone());
                    Ok(())
                })?;
                json!(spec.analyses)
            }
            "review_analysis_input" => {
                let (_, input) = self.analysis(&self.spec(a)?, a)?;
                json!(input)
            }
            "review_rob_tools" => {
                // With a review: its own tools (saved in the assessor model) after the shipped ones.
                let mut tools: Vec<(rob::Tool, bool)> = rob::tools().into_iter().map(|t| (t, false)).collect();
                if let Some(review) = arg::<Option<String>>(a, "reviewId")? {
                    let spec = self.specs().get(&review)?;
                    tools.extend(rob::classic::custom_tools(&spec).values().map(|t| (rob::classic::convert(t), true)));
                }
                json!(tools.iter().map(|(t, custom)| json!({ "id": t.id, "name": t.name, "title": t.title, "version": t.version, "design": t.design, "licence": t.licence, "citation": t.citation, "url": t.url, "itemsPending": t.items_pending, "custom": custom })).collect::<Vec<_>>())
            }
            "review_rob_tool" => match arg::<Option<String>>(a, "reviewId")? {
                Some(review) => json!(rob::classic::review_tool(&self.specs().get(&review)?, &arg::<String>(a, "toolId")?)?),
                None => json!(rob::tool(&arg::<String>(a, "toolId")?)?),
            },
            "review_rob_setup" => {
                let id: String = arg(a, "reviewId")?;
                let tool = rob::classic::review_tool(&self.specs().get(&id)?, &arg::<String>(a, "toolId")?)?;
                let (spec, db) = self.specs().update(&id, |s| rob::db::setup(dbs, s, &tool))?;
                let added = extraction::include(dbs, &spec)?;
                json!({ "databaseId": db, "added": added })
            }
            "review_rob_answer" => {
                let spec = self.spec(a)?;
                let tool = rob::classic::review_tool(&spec, &arg::<String>(a, "toolId")?)?;
                json!(rob::db::answer(dbs, &spec, &tool, &arg::<String>(a, "rowId")?, &arg::<String>(a, "item")?, arg::<Option<String>>(a, "value")?.as_deref(), &arg::<String>(a, "person")?)?)
            }
            "review_rob_judge" => {
                let spec = self.spec(a)?;
                let tool = rob::classic::review_tool(&spec, &arg::<String>(a, "toolId")?)?;
                json!(rob::db::judge(dbs, &spec, &tool, &arg::<String>(a, "rowId")?, &arg::<String>(a, "domain")?, arg::<Option<String>>(a, "level")?.as_deref(), arg::<Option<String>>(a, "reason")?.as_deref(), arg::<Option<String>>(a, "support")?.as_deref(), &arg::<String>(a, "person")?)?)
            }
            "review_rob_assessments" => {
                let spec = self.spec(a)?;
                json!(self.assessments(&spec, &rob::classic::review_tool(&spec, &arg::<String>(a, "toolId")?)?)?)
            }
            "review_rob_report" => {
                let spec = self.spec(a)?;
                let tool = rob::classic::review_tool(&spec, &arg::<String>(a, "toolId")?)?;
                json!(rob::report::report(&tool, &self.assessments(&spec, &tool)?, arg::<Option<bool>>(a, "detail")?.unwrap_or(true)))
            }
            "review_runtime_detect" => json!(runtime::detect(RunnerKind::parse(&arg::<String>(a, "runner")?)?)),
            "review_runtime_prepare" => {
                let spec = self.spec(a)?;
                let (analysis, input) = self.analysis(&spec, a)?;
                let rt = runtime::detect(RunnerKind::parse(&arg::<String>(a, "runner")?)?);
                if !rt.found {
                    return Err(format!("{} is not installed on this Mac", if rt.kind == RunnerKind::R { "R" } else { "Python" }));
                }
                let plan = runtime::plan(&rt);
                let project = self.project(&spec, &analysis);
                if !arg::<Option<bool>>(a, "confirm")?.unwrap_or(false) {
                    return Ok(json!({ "plan": plan, "prepared": runtime::prepared(&project, rt.kind), "folder": project.root }));
                }
                json!({ "jobId": runtime::start_prepare(&self.jobs, &project, &input, &rt, &plan)?, "plan": plan, "folder": project.root })
            }
            "review_analysis_export" => {
                let spec = self.spec(a)?;
                let (analysis, input) = self.analysis(&spec, a)?;
                let project = self.project(&spec, &analysis);
                let written = project.export(&input, RunnerKind::parse(&arg::<String>(a, "runner")?)?, arg::<Option<bool>>(a, "overwrite")?.unwrap_or(false))?;
                json!({ "folder": project.root, "written": written })
            }
            "review_analysis_run" => {
                let spec = self.spec(a)?;
                let (analysis, input) = self.analysis(&spec, a)?;
                let runner = arg::<Option<String>>(a, "runner")?.unwrap_or_else(|| "key".into());
                let announce = json!({ "reviewId": spec.id, "analysisId": analysis.id, "runner": runner });
                match RunnerKind::parse(&runner)? {
                    // Key's engine runs in place: the command's manifest notice announces it.
                    RunnerKind::Key => {
                        let mut finished = announce;
                        finished["ok"] = json!(true);
                        json!({ "result": KeyRunner.run(&input)?, "finished": finished })
                    }
                    kind => {
                        let rt = runtime::detect(kind);
                        json!({ "jobId": runtime::start_run_announced(&self.jobs, &self.project(&spec, &analysis), &input, &rt, Some(announce))? })
                    }
                }
            }
            "review_analysis_poll" => json!(self.jobs.poll(&arg::<String>(a, "jobId")?)?),
            "review_analysis_cancel" => {
                self.jobs.cancel(&arg::<String>(a, "jobId")?)?;
                Json::Null
            }
            "review_analysis_result" => json!(self.result(&self.spec(a)?, a)?),
            "review_grade" => {
                let spec = self.spec(a)?;
                let result = self.result(&spec, a)?;
                let rating: Option<grade::Rating> = arg(a, "rating")?;
                json!({ "suggestions": grade::suggest(&result, arg::<Option<f64>>(a, "highRiskWeight")?), "certainty": rating.map(|r| grade::certainty(&r)).transpose()? })
            }
            "review_output_render" | "review_output_insert" => {
                let spec = self.spec(a)?;
                let target = Target::parse(&arg::<Option<String>>(a, "target")?.unwrap_or_else(|| "docx".into()))?;
                let output: Json = arg(a, "output")?;
                // A file takes the payload for its kind (LaTeX or Markdown) and is written here.
                let path: Option<String> = arg(a, "path")?;
                let file = match (target, &path) {
                    (Target::File, Some(p)) => Some((std::path::PathBuf::from(p), crate::outputs::file::kind_of(std::path::Path::new(p))?)),
                    (Target::File, None) => return Err("Name the file to insert into (path)".into()),
                    _ => None,
                };
                let build = match &file {
                    Some((_, crate::outputs::file::FileKind::Latex)) => Target::Latex,
                    Some(_) => Target::Generic,
                    None => target,
                };
                let mut payload = self.output(&spec, &output, build)?;
                payload.target = target;
                for key in &payload.citations {
                    self.ensure_method_reference(key)?;
                }
                if command == "review_output_insert" {
                    let id = payload.marker.rsplit('/').next().unwrap_or("").to_string();
                    let mut anchor = arg::<Option<String>>(a, "anchor")?;
                    if let Some((p, _)) = &file {
                        payload.placed = Some(crate::outputs::file::place(p, &payload)?);
                        anchor = Some(format!("file:{}", p.display()));
                    }
                    let place = json!({ "target": target, "anchor": anchor, "at": now() });
                    self.specs().update(&spec.id, |s| {
                        match s.outputs.iter_mut().find(|o| o.id == id) {
                            Some(o) => {
                                o.options = output.clone();
                                o.inserted.push(place.clone());
                            }
                            None => s.outputs.push(crate::spec::OutputRecord { id: id.clone(), kind: output["kind"].as_str().unwrap_or("").into(), options: output.clone(), inserted: vec![place.clone()] }),
                        }
                        Ok(())
                    })?;
                }
                json!(payload)
            }
            "review_output_outbox" => {
                // What was inserted for an add-in (Key Cite in Word or LibreOffice) since `after`,
                // newest first, rendered again from the saved options; the add-in places it.
                let target = Target::parse(&arg::<String>(a, "target")?)?;
                if !target.is_addin() {
                    return Err("The outbox is for wordDesktop or libreOffice".into());
                }
                let after = arg::<Option<i64>>(a, "after")?.unwrap_or_else(|| now() - OUTBOX_WINDOW_MS);
                let review = arg::<Option<String>>(a, "reviewId")?;
                let mut queued = Vec::new();
                for spec in self.specs().list()? {
                    if review.as_ref().is_some_and(|r| *r != spec.id) {
                        continue;
                    }
                    for record in &spec.outputs {
                        let at = record.inserted.iter().filter(|p| p["target"] == json!(target)).filter_map(|p| p["at"].as_i64()).max();
                        if let Some(at) = at.filter(|at| *at > after) {
                            queued.push((at, spec.clone(), record.clone()));
                        }
                    }
                }
                queued.sort_by(|x, y| y.0.cmp(&x.0));
                queued.truncate(OUTBOX_LIMIT);
                let mut items = Vec::new();
                for (at, spec, record) in queued {
                    let mut payload = self.output(&spec, &record.options, target)?;
                    payload.target = target;
                    let label = payload.figure.as_ref().map(|f| f.alt.clone()).filter(|alt| !alt.is_empty()).unwrap_or_else(|| output_label(&record.kind).to_string());
                    items.push(json!({ "reviewId": spec.id, "review": spec.title, "outputId": record.id, "kind": record.kind, "label": label, "output": record.options, "at": at, "payload": payload }));
                }
                json!({ "items": items, "now": now() })
            }
            "review_output_refresh" => {
                // A document's text (LaTeX source, HTML): every marked output of this review
                // is rendered again from its saved options and replaced in place.
                let spec = self.spec(a)?;
                let target = Target::parse(&arg::<Option<String>>(a, "target")?.unwrap_or_else(|| "latex".into()))?;
                let mut document: String = arg(a, "document")?;
                let mut refreshed = Vec::new();
                for (review, output) in insert::markers_in(&document) {
                    if review != spec.id {
                        continue;
                    }
                    let Some(saved) = spec.outputs.iter().find(|o| o.id == output) else { continue };
                    let mut options = saved.options.clone();
                    options["id"] = json!(output);
                    let payload = self.output(&spec, &options, target)?;
                    let replacement = payload.latex.or(payload.html).unwrap_or_default();
                    if let Some(next) = insert::replace_block(&document, &payload.marker, &replacement) {
                        document = next;
                        refreshed.push(output);
                    }
                }
                json!({ "document": document, "refreshed": refreshed })
            }
            "review_output_snippet" => json!(self.snippet(&self.spec(a)?, &arg::<String>(a, "section")?)?),
            other => match crate::port::actions::classic_command(other) {
                Some(v1) => {
                    let mut args = crate::port::actions::classic_args(a);
                    if matches!(v1.as_str(), "review_import_file" | "review_preview_file" | "review_migrate_preview" | "review_migrate" | "review_import_review") {
                        crate::port::actions::read_path(&mut args)?;
                    }
                    let root = self.dbs.store().root().to_path_buf();
                    match crate::port::host::commands::dispatch(&root, self.classic, &self.library, &v1, &args) {
                        Some(result) => result?,
                        None => return Err(format!("Unknown review command {other}")),
                    }
                }
                None => return Err(format!("Unknown review command {other}")),
            },
        })
    }
}

/// How far back the add-ins' outbox reaches without `after`, and how many it answers.
const OUTBOX_WINDOW_MS: i64 = 24 * 60 * 60 * 1000;
const OUTBOX_LIMIT: usize = 20;

/// An output's name where the add-ins list what waits for them.
fn output_label(kind: &str) -> &str {
    match kind {
        "prisma" => "PRISMA flow diagram",
        "studyTable" => "Study table",
        "coverage" => "Coverage table",
        "rob" => "Risk of bias",
        "forest" => "Forest plot",
        "funnel" => "Funnel plot",
        "sof" => "Summary of findings",
        "snippet" => "Text",
        other => other,
    }
}

fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

impl Instance for Review {
    fn dispatch(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        // The library's ⌘Z / ⇧⌘Z (the host's `library_journal_step` hook): a link change the
        // step carries is undone or redone on the review's side too.
        if command == "library_journal_step" {
            let root = self.dbs.store().root().to_path_buf();
            return Some(crate::port::host::commands::library_undo(&root, self.classic, &self.library, args.get("undo").and_then(Json::as_bool).unwrap_or(true)));
        }
        command.starts_with("review_").then(|| self.run(command, args))
    }
    fn busy(&self) -> bool {
        self.jobs.busy() || crate::port::host::std_b::chasing()
    }
    fn stop(&self) {
        self.jobs.cancel_all();
        crate::port::host::std_b::cancel_all();
    }
}
