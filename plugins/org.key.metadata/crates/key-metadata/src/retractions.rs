// org.key.metadata: "Update metadata…" with a field diff, and retraction and correction notices
// (key-store's refresh.rs and retractions.rs hold what is stored). Moved from the desktop host's
// hygiene.rs, which keeps the journal and duplicates (the library's).
//
// A low-priority recheck (the scheduler's `retractions` job) runs only while indexing is idle: DOIs are rechecked for
// retractions (OpenAlex `is_retracted` in batches, then Crossref's `updates:` filter, which
// carries the Retraction Watch data), each DOI about once a week and only while automatic
// lookups are on (Settings → Library). Turned off, the plugin's job leaves the scheduler.
use crate::lookups::{self as openalex, Lookups, json_output};
use key_plugin::arg;
use key_store::refresh::{self, Published, RefreshApply, RefreshProposal};
use key_store::{EnrichJob, Notice, Store, notice_for};
use serde_json::{Value as Json, json};
use std::{
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};

const WEEK_MS: i64 = 7 * 24 * 60 * 60 * 1000;
/// Between two Crossref requests of the background recheck.
const CROSSREF_PACE: Duration = Duration::from_millis(1500);
/// Sources asked about at once in "Update metadata…".
const MAX_REFRESH: usize = 100;

// ── Requests ────────────────────────────────────────────────

/// Recorded Crossref answers for tests and smokes (KEY_OPENALEX_FIXTURES): crossref-updates.json
/// lists notices, crossref-works.json lists works by DOI.
fn crossref_fixture(name: &str) -> Option<Vec<Json>> {
    let dir = openalex::fixtures()?;
    let value: Json = std::fs::read_to_string(dir.join(name)).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(json!({}));
    Some(value["message"]["items"].as_array().cloned().unwrap_or_default())
}

/// One Crossref request, paced against the others of this module.
fn crossref(path: &str, query: &[(&str, &str)], mailto: &str) -> Result<Json, String> {
    static LAST: Mutex<Option<Instant>> = Mutex::new(None);
    {
        let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(wait) = last.and_then(|l| CROSSREF_PACE.checked_sub(l.elapsed())) {
            thread::sleep(wait);
        }
        *last = Some(Instant::now());
    }
    let response = key_reference::crossref_get(path, query, Some(mailto))?;
    match response.status {
        200..=299 => serde_json::from_slice(&response.body).map_err(|e| format!("Crossref sent an unreadable answer: {e}")),
        404 => Ok(json!({})),
        status => Err(format!("Crossref returned HTTP {status}")),
    }
}

/// Crossref's record of a DOI (`message`), if it has one.
fn crossref_work(doi: &str, mailto: &str) -> Result<Option<Json>, String> {
    if let Some(items) = crossref_fixture("crossref-works.json") {
        return Ok(items.into_iter().find(|i| i["DOI"].as_str().is_some_and(|d| d.eq_ignore_ascii_case(doi))));
    }
    let value = crossref(&format!("works/{doi}"), &[], mailto)?;
    Ok(value.get("message").filter(|m| m.is_object()).cloned())
}

/// The most serious notice Crossref lists for a DOI (Retraction Watch and publishers).
pub(crate) fn crossref_notice(doi: &str, mailto: &str) -> Result<Option<Notice>, String> {
    let items = match crossref_fixture("crossref-updates.json") {
        Some(items) => items,
        None => {
            let filter = format!("updates:{doi}");
            let value = crossref("works", &[("filter", &filter), ("select", "DOI,update-to"), ("rows", "20")], mailto)?;
            value["message"]["items"].as_array().cloned().unwrap_or_default()
        }
    };
    Ok(notice_for(doi, &items))
}

// ── Retractions ─────────────────────────────────────────────

/// Checks these sources (id, lower-case DOI) now. Answers how many became flagged.
fn check_retractions(store: &Store, options: &openalex::Options, due: &[(String, String)]) -> Result<usize, String> {
    let batchable: Vec<&(String, String)> = due.iter().filter(|(_, d)| !d.contains(['|', ',']) && d.starts_with("10.")).collect();
    let mut flags: std::collections::HashMap<String, bool> = Default::default();
    for chunk in batchable.chunks(50) {
        let filter = format!("doi:{}", chunk.iter().map(|(_, d)| d.as_str()).collect::<Vec<_>>().join("|"));
        let page = openalex::get("works", &[("filter", &filter), ("select", "id,doi,is_retracted"), ("per-page", "50")], options).map_err(|f| f.message())?;
        for work in page["results"].as_array().into_iter().flatten() {
            if let (Some(doi), Some(retracted)) = (work["doi"].as_str(), work["is_retracted"].as_bool()) {
                let doi = doi.to_ascii_lowercase();
                let doi = doi.trim_start_matches("https://doi.org/").to_string();
                flags.insert(doi, retracted);
            }
        }
    }
    let mut flagged = 0;
    for (id, doi) in due {
        // Without Crossref's answer the source stays due, so a known notice is not lost.
        let Ok(notice) = crossref_notice(doi, &options.mailto) else { continue };
        if store.apply_retraction_check(id, flags.get(doi).copied(), notice.as_ref())? {
            flagged += 1;
        }
    }
    Ok(flagged)
}

/// The scheduler's job that rechecks retractions (manifest `scheduling.jobs`,
/// `metadata.retraction.recheck`).
pub const JOB: &str = "retractions";

/// How long the app settles after opening before the first recheck (seconds; three with
/// recorded answers, so smokes see it).
fn settle() -> Duration {
    Duration::from_secs(if openalex::fixtures().is_some() { 3 } else { 120 })
}

/// One run of the recheck job: up to 25 due DOIs while automatic lookups are on and indexing is
/// idle. Answers `{nextRunInMs}` with the pace the old recheck kept: 30 seconds while more are
/// due, half an hour once none is, five minutes while lookups are off or indexing is busy (and
/// the rest of the settling time after opening). With nothing due it answers after one query.
pub fn recheck(openalex: &Lookups) -> Json {
    let settling = settle().saturating_sub(openalex.age());
    let pause = if !settling.is_zero() {
        settling
    } else {
        key_store::priority::with_class(key_store::priority::Class::Idle, || {
            let options = openalex.options();
            let mut pause = Duration::from_secs(5 * 60);
            if options.auto && !openalex.stopped() && openalex.seams.indexing_idle() {
                match openalex.store.retraction_due(WEEK_MS, 25) {
                    Ok(due) if !due.is_empty() => {
                        let _ = check_retractions(&openalex.store, &options, &due);
                        pause = Duration::from_secs(30);
                    }
                    Ok(_) => pause = Duration::from_secs(30 * 60),
                    Err(_) => {}
                }
            }
            pause
        })
    };
    json!({ "nextRunInMs": pause.as_millis() as u64 })
}

/// With recorded answers the first recheck comes once the short settle is over (the job's
/// period is the real one).
pub fn ask_early(openalex: &Lookups) {
    if openalex::fixtures().is_none() {
        return;
    }
    let lookups = openalex.clone();
    thread::Builder::new()
        .name("key-retractions".into())
        .spawn(move || {
            thread::sleep(settle());
            if !lookups.stopped() {
                lookups.seams.run_job_now(JOB);
            }
        })
        .ok();
}

// ── Update metadata ─────────────────────────────────────────

fn refresh_one(store: &Store, options: &openalex::Options, id: &str) -> RefreshProposal {
    let failed = |title: &str, error: String| RefreshProposal { id: id.into(), title: title.into(), error: Some(error), ..Default::default() };
    let source = match store.source(id) {
        Ok(Some(source)) => source,
        _ => return failed("", "Source not found".into()),
    };
    let title = source.title().to_string();
    // Sources whose site, journal or publisher has an icon take it now.
    crate::icons::backfill(store, id);
    let edited = store.edited_fields(id).unwrap_or_default();
    let arxiv_doi = source.field("arxivId").and_then(key_store::duplicates::normalize_arxiv).map(|a| format!("10.48550/arxiv.{a}"));
    let job = EnrichJob {
        id: id.into(),
        doi: source.field("doi").map(String::from).or(arxiv_doi),
        pmid: source.field("pmid").map(String::from),
        openalex_id: source.field("openalexId").map(String::from),
        title: Some(title.clone()).filter(|t| !t.trim().is_empty()),
        year: source.fields.get("year").and_then(Json::as_i64),
        attempts: 0,
    };
    let surnames: Vec<String> = source.creators.iter().filter_map(|c| c.family.clone().or_else(|| c.literal.clone())).collect();
    let (work, doi) = match openalex::find_work(&job, options, None, &surnames) {
        Ok((work, _)) => {
            let doi = work["doi"].as_str().map(|d| d.trim_start_matches("https://doi.org/").to_ascii_lowercase());
            (Some(work), doi)
        }
        Err(openalex::Fail::Unlisted { doi, .. }) => (None, Some(doi)),
        Err(openalex::Fail::NotFound) => (None, job.doi.clone().filter(|d| d.starts_with("10.") || d.contains("doi.org"))),
        Err(fail) => return failed(&title, fail.message()),
    };
    // Crossref: when OpenAlex has nothing, or to fill what it lacks and to see a preprint's relation.
    let crossref = match (&work, &doi) {
        (_, Some(doi)) => crossref_work(doi.trim_start_matches("https://doi.org/"), &options.mailto).ok().flatten(),
        _ => None,
    };
    let mut proposed = work.as_ref().map(refresh::openalex_fields).unwrap_or_default();
    if let Some(item) = &crossref {
        for (key, value) in refresh::crossref_fields(item) {
            proposed.entry(key).or_insert(value);
        }
    }
    if work.is_none() && crossref.is_none() {
        return failed(&title, "Not found in OpenAlex or Crossref".into());
    }
    let via = if work.is_some() { "openalex" } else { "crossref" };
    let mut proposal = refresh::proposal(&source, &edited, &proposed, via);
    proposal.published = refresh::published_version(&source, work.as_ref(), crossref.as_ref()).map(|mut p: Published| {
        p.source_id = store.source_for_work(None, Some(&p.doi)).ok().flatten().filter(|s| s != id);
        p
    });
    proposal
}

/// The plugin's update and retraction commands.
pub fn dispatch(lookups: &Lookups, command: &str, args: &Json) -> Option<Result<Json, String>> {
    let store = &lookups.store;
    let changed = || lookups.seams.wake_library();
    let result: Result<Json, String> = match command {
        // Update metadata.
        "store_refresh_metadata" => arg::<Vec<String>>(args, "ids").and_then(|ids| {
            let options = lookups.options();
            let proposals: Vec<RefreshProposal> = ids.iter().take(MAX_REFRESH).map(|id| refresh_one(store, &options, id)).collect();
            json_output(proposals)
        }),
        "store_apply_metadata" => arg::<Vec<RefreshApply>>(args, "items").and_then(|items| {
            let op = store.apply_refresh(&items)?;
            changed();
            json_output(op)
        }),
        "store_add_published" => (|| {
            let (id, op) = store.add_published_version(&arg::<String>(args, "id")?, &arg::<Published>(args, "published")?)?;
            lookups.wake();
            changed();
            json_output(json!({ "id": id, "entry": op.entry }))
        })(),
        // Retractions.
        "store_retractions" => store.retraction_summary().and_then(json_output),
        "store_retractions_seen" => store.mark_retractions_seen().and_then(|()| json_output(true)),
        "store_retraction_dismiss" => (|| json_output(store.dismiss_retraction(&arg::<Vec<String>>(args, "ids")?, arg::<Option<bool>>(args, "dismissed")?.unwrap_or(true))?))(),
        // "Check for retractions" on a selection (or everything due), now.
        "store_retraction_check" => (|| {
            let ids: Option<Vec<String>> = arg(args, "ids")?;
            let due: Vec<(String, String)> = match ids {
                Some(ids) => ids.iter().filter_map(|id| store.source(id).ok().flatten()).filter_map(|s| s.field("doi").map(|d| (s.id.clone(), d.trim().to_ascii_lowercase()))).collect(),
                None => store.retraction_due(WEEK_MS, 50)?,
            };
            let flagged = check_retractions(store, &lookups.options(), &due)?;
            json_output(json!({ "checked": due.len(), "flagged": flagged }))
        })(),
        _ => return None,
    };
    Some(result)
}
