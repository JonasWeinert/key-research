// org.key.metadata: "Update metadata…" with a field diff, and retraction and correction notices
// (key-store's refresh.rs and retractions.rs hold what is stored). Moved from the desktop host's
// hygiene.rs, which keeps the journal and duplicates (the library's).
//
// A low-priority recheck (the scheduler's `retractions` job) runs only while indexing is idle: DOIs are rechecked for
// retractions (OpenAlex `is_retracted` in batches, then Crossref's `updates:` filter, which
// carries the Retraction Watch data), each DOI about once a week and only while automatic
// lookups are on (Settings → Library). Turned off, the plugin's job leaves the scheduler.
//
// "Update metadata…" and "Check for retractions" are the person's: they run at interactive (or
// high) priority through the hosts' shared gates, try each request once, skip the recheck's
// gentle Crossref pace, and never wait for site icons (those are fetched afterwards on a
// background queue). Update metadata reports its progress per source
// (`store_refresh_progress`).
use crate::lookups::{self as openalex, Lookups, json_output};
use key_plugin::arg;
use key_store::refresh::{self, Published, RefreshApply, RefreshProposal};
use key_store::{EnrichJob, Notice, Store, notice_for};
use serde_json::{Value as Json, json};
use key_safe_http::{Pacer, Priority, current_priority, with_priority};
use std::{
    collections::HashMap,
    sync::Mutex,
    thread,
    time::Duration,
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

/// The background recheck's pace between two Crossref requests (a reservation; the wait
/// holds no lock).
static RECHECK_PACE: Pacer = Pacer::new(CROSSREF_PACE);

/// Waits for the recheck's pace, unless the person asked (interactive or high priority).
/// False when the pace would outlast the thread's deadline.
fn recheck_paced() -> bool {
    current_priority() <= Priority::High || openalex::paced(&RECHECK_PACE)
}

/// One Crossref request. Background work keeps the recheck's gentle pace; something the person
/// asked for (interactive or high priority) passes only Crossref's shared gate, where it goes
/// first.
fn crossref(path: &str, query: &[(&str, &str)], mailto: &str) -> Result<Json, String> {
    if !recheck_paced() {
        return Err("Crossref: the run's time is up".into());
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
        key_store::priority::with_class(key_store::priority::Class::Idle, || with_priority(Priority::Background, || {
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
        }))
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

/// Update metadata's progress per run the app named (`progressId`): how many of how many
/// sources are done, and the proposals so far. A finished run is forgotten once read; at most
/// a few runs are kept.
#[derive(Default)]
struct RefreshRun {
    total: usize,
    proposals: Vec<Json>,
    done: bool,
}

static REFRESH_RUNS: Mutex<Option<HashMap<String, RefreshRun>>> = Mutex::new(None);
const MAX_REFRESH_RUNS: usize = 8;

fn report_progress(key: &str, total: usize, proposal: Option<&RefreshProposal>) {
    let mut runs = REFRESH_RUNS.lock().unwrap_or_else(|e| e.into_inner());
    let runs = runs.get_or_insert_with(HashMap::new);
    if !runs.contains_key(key) && runs.len() >= MAX_REFRESH_RUNS {
        let finished: Vec<String> = runs.iter().filter(|(_, r)| r.done).map(|(k, _)| k.clone()).collect();
        for stale in finished {
            runs.remove(&stale);
        }
        if runs.len() >= MAX_REFRESH_RUNS {
            return;
        }
    }
    let run = runs.entry(key.to_string()).or_default();
    run.total = total;
    if let Some(proposal) = proposal.and_then(|p| serde_json::to_value(p).ok()) {
        run.proposals.push(proposal);
    }
}

fn finish_progress(key: &str) {
    if let Some(run) = REFRESH_RUNS.lock().unwrap_or_else(|e| e.into_inner()).get_or_insert_with(HashMap::new).get_mut(key) {
        run.done = true;
    }
}

/// `{done, total, finished, proposals}` of a run; a finished run is forgotten once read.
fn refresh_progress(key: &str) -> Json {
    let mut runs = REFRESH_RUNS.lock().unwrap_or_else(|e| e.into_inner());
    let runs = runs.get_or_insert_with(HashMap::new);
    let Some(run) = runs.get(key) else {
        return json!({ "done": 0, "total": 0, "finished": false, "proposals": [] });
    };
    let answer = json!({ "done": run.proposals.len(), "total": run.total, "finished": run.done, "proposals": run.proposals });
    if run.done {
        runs.remove(key);
    }
    answer
}

fn refresh_one(store: &Store, options: &openalex::Options, id: &str) -> RefreshProposal {
    let failed = |title: &str, error: String| RefreshProposal { id: id.into(), title: title.into(), error: Some(error), ..Default::default() };
    let source = match store.source(id) {
        Ok(Some(source)) => source,
        _ => return failed("", "Source not found".into()),
    };
    let title = source.title().to_string();
    // Sources whose site, journal or publisher has an icon take it soon, on the icons'
    // background queue: the person's answer never waits for an icon.
    crate::icons::backfill_later(store.clone(), id.to_string());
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
        // The person waits: interactive priority, one try per request. With `progressId`, the
        // proposals so far can be read while it runs (`store_refresh_progress`).
        "store_refresh_metadata" => arg::<Vec<String>>(args, "ids").and_then(|ids| {
            let options = lookups.options();
            let progress: Option<String> = arg(args, "progressId")?;
            let ids: Vec<&String> = ids.iter().take(MAX_REFRESH).collect();
            let proposals = with_priority(Priority::Interactive, || {
                let mut proposals: Vec<RefreshProposal> = Vec::with_capacity(ids.len());
                for id in &ids {
                    proposals.push(refresh_one(store, &options, id));
                    if let Some(key) = &progress {
                        report_progress(key, ids.len(), proposals.last());
                    }
                }
                proposals
            });
            if let Some(key) = &progress {
                finish_progress(key);
            }
            json_output(proposals)
        }),
        "store_refresh_progress" => arg::<String>(args, "progressId").map(|key| refresh_progress(&key)),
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
            // The person asked: ahead of background work, one try per request, without the
            // recheck's pace.
            let flagged = with_priority(Priority::Interactive, || check_retractions(store, &lookups.options(), &due))?;
            json_output(json!({ "checked": due.len(), "flagged": flagged }))
        })(),
        _ => return None,
    };
    Some(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn update_metadata_reports_each_source_as_it_finishes() {
        let key = "test-run";
        assert_eq!(refresh_progress(key)["total"], 0);
        let first = RefreshProposal { id: "a".into(), ..Default::default() };
        report_progress(key, 2, Some(&first));
        let midway = refresh_progress(key);
        assert_eq!((midway["done"].as_u64(), midway["total"].as_u64(), midway["finished"].as_bool()), (Some(1), Some(2), Some(false)));
        assert_eq!(midway["proposals"][0]["id"], "a");
        report_progress(key, 2, Some(&RefreshProposal { id: "b".into(), ..Default::default() }));
        finish_progress(key);
        let done = refresh_progress(key);
        assert_eq!((done["done"].as_u64(), done["finished"].as_bool()), (Some(2), Some(true)));
        assert_eq!(refresh_progress(key)["total"], 0, "a finished run is forgotten once read");
    }

    #[test]
    fn the_recheck_pace_is_for_background_work_only() {
        // The pace's next slot is far away: a person's request is not held by it, and a
        // background one gives up once its deadline is past.
        RECHECK_PACE.reserve();
        RECHECK_PACE.reserve();
        let started = std::time::Instant::now();
        assert!(with_priority(Priority::High, recheck_paced));
        assert!(with_priority(Priority::Interactive, recheck_paced));
        assert!(started.elapsed() < Duration::from_millis(50));
        let background = with_priority(Priority::Background, || {
            key_safe_http::with_deadline(std::time::Instant::now(), recheck_paced)
        });
        assert!(!background);
    }
}
