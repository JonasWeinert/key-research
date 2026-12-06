// This host's side of the kernel scheduler (crates/key-scheduler). Every command is booked to
// the plugin that owns it (its catalogue action's manifest owner, else the layer map's command
// families below), background loops take slots, and a shown database holds org.key.databases.
//
// Under Key the kernel's ledger (key-kernel-host, crates/key-kernel/src/ledger.rs) is the only
// authority: main attaches this host with `scheduler_remote` (in its prelude), and from then on
// background slots are requested from and returned to the kernel and usage is reported to it,
// over this host's own channel (events to main, `scheduler_remote` requests back). The local
// ledger below only serves a host run on its own (tests, tools), and the owner lookup.
use crate::ipc::{Output, arg, json_output};
use key_scheduler::{Class, Kind, Limits, Policy, ResidentBudget, Residency, Trigger, live::Live, signals};
use serde_json::Value as Json;
use std::sync::{Arc, OnceLock};

/// The process's ledger, with every first-party plugin registered.
pub fn live() -> &'static Arc<Live> {
    static LIVE: OnceLock<Arc<Live>> = OnceLock::new();
    LIVE.get_or_init(|| {
        // Tests and KEY_SCHEDULER_SIGNALS=off see a user at the keyboard on power.
        let source: Box<dyn key_scheduler::SignalSource> = if cfg!(test) || std::env::var("KEY_SCHEDULER_SIGNALS").is_ok_and(|v| v == "off") {
            Box::new(signals::FakeSignals::default())
        } else {
            Box::new(signals::SystemSignals)
        };
        let live = Arc::new(Live::new(Policy::for_machine(), source));
        live.with(|s, now| {
            for registration in key_scheduler::first_party::registrations() {
                s.register(registration, now);
            }
        });
        let ticker = live.clone();
        let _ = std::thread::Builder::new().name("key-scheduler".into()).spawn(move || {
            key_store::priority::set_thread_class(Class::Background.into_store());
            let mut seconds = 0u64;
            loop {
                std::thread::sleep(std::time::Duration::from_secs(1));
                seconds += 1;
                if seconds % METER_EVERY_SECS == 0 {
                    book_metered();
                }
                // On its own the host's ledger says what background work may borrow.
                if !attached() {
                    lend_indexing(ticker.with(|s, _| s.class_limit(Class::Background)));
                }
                // On its own the host's ledger unloads idle plugins here; attached, the kernel's
                // does and main says so (`scheduler_remote {unload}`). Jobs run as actions (main).
                let tick = ticker.tick();
                if !attached() {
                    unloaded(&tick.unload);
                }
            }
        });
        live
    })
}

/// What the host's compiled-in plugins do when the ledger unloads one: each running library
/// hands its packages here (`on_unload`), and `Plugins::unload` tells the plugin's instance.
type UnloadHook = Box<dyn Fn(&str) -> bool + Send + Sync>;
fn unload_hooks() -> &'static std::sync::Mutex<Vec<UnloadHook>> {
    static HOOKS: OnceLock<std::sync::Mutex<Vec<UnloadHook>>> = OnceLock::new();
    HOOKS.get_or_init(Default::default)
}

/// Registers what unloading a plugin does in this host (a library's packages).
pub fn on_unload(hook: impl Fn(&str) -> bool + Send + Sync + 'static) {
    unload_hooks().lock().unwrap_or_else(|e| e.into_inner()).push(Box::new(hook));
}

/// The ledger unloaded these plugins (its idle timeout, or Unload in the activity monitor):
/// their compiled-in instances let go of what they rebuild on demand. Answers how many did.
pub fn unloaded(plugins: &[String]) -> usize {
    let hooks = unload_hooks().lock().unwrap_or_else(|e| e.into_inner());
    plugins.iter().map(|plugin| hooks.iter().filter(|hook| hook(plugin)).count()).sum()
}

/// How often metered work (indexing's CPU, network bytes) is booked to the ledger.
const METER_EVERY_SECS: u64 = 5;

/// Network bytes sent on a thread with no plugin account, by the shared client's purpose.
const PURPOSES: &[(&str, &str)] = &[
    ("web-search.", "org.key.web"),
    ("feeds", "org.key.feeds"),
    ("connectors", "org.key.literature"),
    ("key-reference.", "org.key.metadata"),
    ("models", "org.key.search"),
];

/// The plugin a safe-HTTP account names: a plugin id (`with_account`), or a shared client's
/// purpose. Bytes nobody claimed are not booked.
pub fn plugin_for_account(account: &str) -> Option<&str> {
    if let Some((_, plugin)) = PURPOSES.iter().find(|(prefix, _)| account.starts_with(prefix)) {
        return Some(plugin);
    }
    (account != key_safe_http::meter::UNATTRIBUTED && account.contains('.')).then_some(account)
}

/// Books what metered work used since the last time: key-index's threads' CPU to
/// org.key.search, and the safe-HTTP bytes each plugin's requests sent and received.
pub fn book_metered() {
    let cpu_ms = key_search::meter::take_cpu_ms();
    usage("org.key.search", key_scheduler::Usage { cpu_ms, ..Default::default() });
    for (account, net_bytes) in key_safe_http::take_bytes() {
        if let Some(plugin) = plugin_for_account(&account) {
            usage(plugin, key_scheduler::Usage { net_bytes, ..Default::default() });
        }
    }
}

/// Idle borrowing widens key-index's own concurrency: while the ledger lends background work
/// more slots than its floor, bulk indexing reads more documents at once. Pause, the power
/// policy's hold and pressure still stop the extra readers (key-index `meter`).
fn lend_indexing(background_limit: usize) {
    key_search::meter::set_width(key_search::meter::width_for(background_limit, Policy::for_machine().background_slots));
}

trait IntoStore {
    fn into_store(self) -> key_store::priority::Class;
}
impl IntoStore for Class {
    fn into_store(self) -> key_store::priority::Class {
        key_store::priority::Class::parse(&serde_json::to_value(self).ok().and_then(|v| v.as_str().map(String::from)).unwrap_or_default()).unwrap_or(key_store::priority::Class::Foreground)
    }
}

/// Commands the host answers itself but books to the plugin whose work they are, by family.
/// They stay here rather than in a manifest: a manifest's `scheduling.commands` describes only
/// what its own crate answers (a guard test checks), and these run in the host (web search and
/// pages, PDF.js and reflow, annotations, lookups, the library's remaining host commands).
const FAMILIES: &[(&str, &str)] = &[
    // Background lookups the host runs for metadata (its web lookups and the scholarly resolver).
    ("store_web_meta_", "org.key.metadata"),
    ("scholarly_", "org.key.metadata"),
    ("library_update_metadata", "org.key.metadata"),
    // The library's document list under its older names (key-store's sources now).
    ("semantic_library", "org.key.library"),
    // The reader's analysis and the person's reading are org.key.pdf's.
    ("library_prioritize", "org.key.pdf"),
    ("processing_interaction", "org.key.pdf"),
    // Suggestions as the search box is typed in: the host's query parser for search.
    ("store_suggest", "org.key.search"),
    // A note's pasted image: the host saves it for notes.
    ("store_note_image_save", "org.key.notes"),
    // PDF.js companions, annotations and reflow: the host's PDF work.
    ("pdfjs_", "org.key.pdf"),
    ("begin_pdfjs", "org.key.pdf"),
    ("library_annotations", "org.key.pdf"),
    ("library_apply_annotations", "org.key.pdf"),
    ("library_save_annotations", "org.key.pdf"),
    ("library_import_annotations", "org.key.pdf"),
    ("store_reflow", "org.key.pdf"),
    ("store_web_reflow", "org.key.web"),
    // Web search, pages and clipping: the host's web service.
    ("web_", "org.key.web"),
    // The library's commands the host still answers (store_links, store_page_chunk, …).
    ("store_", "org.key.library"),
    ("library_", "org.key.library"),
    ("source_", "org.key.library"),
];

/// Kernel commands (status, undo, settings, power, workspace identity): not booked.
const KERNEL: &[&str] = &[
    "store_status", "store_undo", "store_redo", "store_undo_entry", "store_undo_actor", "store_history_revert", "store_history_rollback", "store_history_pin", "store_history_settings_get", "store_history_settings_set", "store_history_stats", "store_ui_get", "store_ui_set", "store_power_", "store_workspace_settings", "store_journal", "store_agent_provenance", "workspace_info", "workspace_rename", "workspace_set_appearance", "host_", "actions_",
    "scheduler_",
];

/// The registered packages' ids and the commands their crates answer (`register!`).
fn registered() -> &'static [(&'static str, &'static [&'static str])] {
    static REGISTERED: OnceLock<Vec<(&'static str, &'static [&'static str])>> = OnceLock::new();
    REGISTERED.get_or_init(|| crate::backend::plugins::first_party().into_iter().map(|p| (p.id, p.commands)).collect())
}

/// The plugin a host command belongs to: the package that schedules it in its manifest
/// (`scheduling.commands`) or whose crate answers it (`register!`), else, for the host's own
/// commands, its family (plugins.md §1's layer map). Kernel commands are not booked.
pub fn plugin_for_command(command: &str) -> Option<&'static str> {
    if let Some((plugin, _)) = crate::priority::package_command(command) {
        return Some(plugin.as_str());
    }
    if KERNEL.iter().any(|p| command.starts_with(p)) {
        return None;
    }
    let answers = |c: &&str| if c.ends_with('_') { command.starts_with(c) } else { command == *c };
    if let Some((plugin, _)) = registered().iter().find(|(_, commands)| commands.iter().any(answers)) {
        return Some(plugin);
    }
    FAMILIES.iter().find(|(prefix, _)| command.starts_with(prefix)).map(|(_, plugin)| *plugin)
}

/// The kernel's ledger, when main attached this host to it.
#[derive(Default)]
struct RemoteState {
    attached: bool,
    next_ticket: u64,
    granted: std::collections::BTreeSet<u64>,
    /// Asked for and not yet granted (a grant for a ticket no longer waited for is ignored).
    pending: std::collections::BTreeSet<u64>,
    /// Running slots the kernel wants back (`yield`), given back at the holder's next checkpoint.
    yields: std::collections::BTreeSet<u64>,
    held: std::collections::BTreeSet<String>,
    background_limit: usize,
}
/// Whether any slot was asked back: the checkpoint's quick look.
static YIELDS: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
struct Remote {
    state: std::sync::Mutex<RemoteState>,
    changed: std::sync::Condvar,
}
fn remote() -> &'static Remote {
    static REMOTE: OnceLock<Remote> = OnceLock::new();
    REMOTE.get_or_init(|| Remote { state: Default::default(), changed: Default::default() })
}
fn remote_state() -> std::sync::MutexGuard<'static, RemoteState> {
    remote().state.lock().unwrap_or_else(|e| e.into_inner())
}
/// Whether the kernel holds the ledger for this host.
pub fn attached() -> bool {
    remote_state().attached
}
/// Tests read what the host would send without starting the process's event writer.
#[cfg(test)]
static SENT: std::sync::Mutex<Option<Vec<(String, Json)>>> = std::sync::Mutex::new(None);
fn emit(name: &str, value: Json) -> bool {
    #[cfg(test)]
    if let Some(sent) = SENT.lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
        sent.push((name.into(), value));
        return true;
    }
    crate::events::emit(name, value)
}
/// A plugin package asks to run one of its own manifest jobs now (`scheduler.job.run`, which
/// main passes to the kernel as that plugin): answers whether it was asked. Not without the
/// kernel's ledger (a host on its own, tests): the caller runs the work itself then.
pub fn run_job_now(plugin: &str, job: &str) -> bool {
    attached() && emit("scheduler.job.run", serde_json::json!({"plugin": plugin, "job": job}))
}
fn report(entry: Json) {
    emit("scheduler.report", serde_json::json!({"reports": [entry]}));
}
/// How long a permit waits for the kernel before the work runs anyway: a kernel that is down
/// must not stall a host's loops (they hold rather than wait where it matters).
const PERMIT_PATIENCE: std::time::Duration = std::time::Duration::from_secs(120);

/// `scheduler_remote`: main attaches the host, hands it granted permits, and tells it what is held.
fn remote_command(args: &Json) -> Result<Output, String> {
    let mut state = remote_state();
    if let Some(attach) = args.get("attach").and_then(Json::as_bool) {
        state.attached = attach;
    }
    for ticket in args.get("granted").and_then(Json::as_array).into_iter().flatten().filter_map(Json::as_u64) {
        if state.pending.remove(&ticket) {
            state.granted.insert(ticket);
        }
    }
    for ticket in args.get("yield").and_then(Json::as_array).into_iter().flatten().filter_map(Json::as_u64) {
        state.yields.insert(ticket);
        YIELDS.store(true, std::sync::atomic::Ordering::SeqCst);
    }
    let unload: Vec<String> = args.get("unload").and_then(Json::as_array).into_iter().flatten().filter_map(Json::as_str).map(String::from).collect();
    if let Some(held) = args.get("held").and_then(Json::as_array) {
        state.held = held.iter().filter_map(Json::as_str).map(String::from).collect();
    }
    if let Some(limit) = args.get("backgroundLimit").and_then(Json::as_u64) {
        state.background_limit = limit as usize;
        lend_indexing(limit as usize);
    }
    let attached = state.attached;
    drop(state);
    remote().changed.notify_all();
    // The meter's clock runs on the ledger's thread.
    let _ = live();
    if !unload.is_empty() {
        unloaded(&unload);
    }
    json_output(serde_json::json!({"attached": attached}))
}

fn next_ticket() -> u64 {
    let mut state = remote_state();
    state.next_ticket += 1;
    state.next_ticket
}

/// Asks the kernel for a background slot and waits for its grant (at most `PERMIT_PATIENCE`),
/// unless `give_up` says so first: then the request is withdrawn and the answer is false.
fn await_remote(ticket: u64, plugin: &str, give_up: &dyn Fn() -> bool) -> bool {
    remote_state().pending.insert(ticket);
    if !emit("scheduler.permit.request", serde_json::json!({"ticket": ticket, "plugin": plugin, "class": "background", "kind": "work"})) {
        remote_state().pending.remove(&ticket);
        return true;
    }
    let deadline = std::time::Instant::now() + PERMIT_PATIENCE;
    let mut state = remote_state();
    while state.attached && !state.granted.contains(&ticket) && std::time::Instant::now() < deadline {
        drop(state);
        if give_up() {
            let mut state = remote_state();
            state.pending.remove(&ticket);
            if !state.granted.remove(&ticket) {
                drop(state);
                // The kernel's queued task goes (a late grant is ignored: no longer pending).
                emit("scheduler.permit.finish", serde_json::json!({"ticket": ticket, "usage": key_scheduler::Usage::default(), "ok": true}));
                return false;
            }
            return true;
        }
        state = remote_state();
        if state.granted.contains(&ticket) {
            break;
        }
        state = remote().changed.wait_timeout(state, std::time::Duration::from_millis(100)).unwrap_or_else(|e| e.into_inner()).0;
    }
    state.pending.remove(&ticket);
    let granted = state.granted.remove(&ticket);
    let fell_back = state.attached && !granted;
    drop(state);
    if fell_back {
        // The kernel did not answer in time: the work runs anyway, and the monitor says so.
        report(serde_json::json!({"kind": "permitFallback", "plugin": plugin}));
    }
    true
}

/// A slot this thread holds while a background step runs: its checkpoints
/// (`key_store::priority::yield_if_needed`) give it back where the ledger asked.
enum Holding {
    Remote { ticket: u64, plugin: String, meter: key_scheduler::live::Meter },
    Local(Option<key_scheduler::live::Permit>),
}
thread_local! {
    static HOLDING: std::cell::RefCell<Vec<Holding>> = const { std::cell::RefCell::new(Vec::new()) };
}
/// Gives the innermost slot back when the step ends (also when it panics).
struct Held;
impl Held {
    fn push(holding: Holding) -> Self {
        HOLDING.with(|h| h.borrow_mut().push(holding));
        Held
    }
}
impl Drop for Held {
    fn drop(&mut self) {
        match HOLDING.with(|h| h.borrow_mut().pop()) {
            Some(Holding::Remote { ticket, meter, .. }) => {
                remote_state().yields.remove(&ticket);
                emit("scheduler.permit.finish", serde_json::json!({"ticket": ticket, "usage": meter.usage(), "ok": true}));
            }
            Some(Holding::Local(permit)) => drop(permit),
            None => {}
        }
    }
}

/// The host's checkpoint (`key_store::priority::set_checkpoint`), between a background loop's
/// small steps: when the ledger asked this thread's slot back (a click in any workspace's
/// window, better work waiting, a plugin paused), the slot goes back and the loop waits for
/// a new one before it goes on.
pub fn checkpoint() {
    let remote = HOLDING.with(|h| match h.borrow().last() {
        Some(Holding::Remote { ticket, plugin, .. }) => Some((*ticket, plugin.clone())),
        _ => None,
    });
    if let Some((ticket, plugin)) = remote {
        if !YIELDS.load(std::sync::atomic::Ordering::SeqCst) {
            return;
        }
        let asked = {
            let mut state = remote_state();
            let asked = state.yields.remove(&ticket);
            YIELDS.store(!state.yields.is_empty(), std::sync::atomic::Ordering::SeqCst);
            asked
        };
        if !asked {
            return;
        }
        let usage = HOLDING.with(|h| match h.borrow().last() {
            Some(Holding::Remote { meter, .. }) => meter.usage(),
            _ => key_scheduler::Usage::default(),
        });
        emit("scheduler.permit.finish", serde_json::json!({"ticket": ticket, "usage": usage, "ok": true}));
        let next = next_ticket();
        await_remote(next, &plugin, &|| false);
        HOLDING.with(|h| {
            if let Some(top) = h.borrow_mut().last_mut() {
                *top = Holding::Remote { ticket: next, plugin, meter: key_scheduler::live::Meter::start() };
            }
        });
        return;
    }
    HOLDING.with(|h| {
        if let Some(Holding::Local(Some(permit))) = h.borrow_mut().last_mut() {
            if permit.should_yield() {
                permit.yield_now();
            }
        }
    });
}

/// The person clicked, typed or scrolled in this window: told to the kernel's ledger (at most
/// every `INTERACTION_REPORT`), which asks background work in every workspace's host to give
/// way until they pause.
pub fn user_action() {
    static LAST: std::sync::Mutex<Option<std::time::Instant>> = std::sync::Mutex::new(None);
    if !attached() {
        return;
    }
    {
        let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
        if last.is_some_and(|at| at.elapsed() < INTERACTION_REPORT) {
            return;
        }
        *last = Some(std::time::Instant::now());
    }
    report(serde_json::json!({"kind": "interaction"}));
}
/// Under the ledger's pause for the person (`INTERACTION_QUIET_MS`), so a burst stays one.
const INTERACTION_REPORT: std::time::Duration = std::time::Duration::from_millis(250);

/// A plugin's long job (an analysis run in R or Python) holding a background slot from start
/// to finish, booked to the plugin: under Key the kernel grants it (`scheduler.permit.request`
/// and `.finish`, the ledger's jobs and permits), on its own the local ledger does.
enum Slot {
    Remote { ticket: u64, meter: key_scheduler::live::Meter },
    Local(Option<key_scheduler::live::Permit>),
}
fn slots() -> &'static std::sync::Mutex<std::collections::HashMap<u64, Slot>> {
    static SLOTS: OnceLock<std::sync::Mutex<std::collections::HashMap<u64, Slot>>> = OnceLock::new();
    SLOTS.get_or_init(Default::default)
}

/// Waits for a background slot for one of a plugin's jobs; answers the job's ticket.
pub fn begin_job(plugin: &str) -> u64 {
    let ticket = next_ticket();
    let slot = if attached() {
        await_remote(ticket, plugin, &|| false);
        Slot::Remote { ticket, meter: key_scheduler::live::Meter::start() }
    } else {
        Slot::Local(live().permit(plugin, Class::Background, Kind::Work))
    };
    slots().lock().unwrap_or_else(|e| e.into_inner()).insert(ticket, slot);
    ticket
}

/// Gives a job's slot back, with whether it succeeded.
pub fn finish_job(ticket: u64, ok: bool) -> bool {
    match slots().lock().unwrap_or_else(|e| e.into_inner()).remove(&ticket) {
        Some(Slot::Remote { ticket, meter }) => {
            emit("scheduler.permit.finish", serde_json::json!({"ticket": ticket, "usage": meter.usage(), "ok": ok}));
            true
        }
        Some(Slot::Local(permit)) => {
            drop(permit);
            true
        }
        None => false,
    }
}

/// The plugin a request is booked to: its catalogue action's owner, else its command family.
pub fn plugin_for(command: &str, action: Option<&str>) -> Option<String> {
    if let Some(owner) = action.and_then(|a| live().with(|s, _| s.owner_of(a).map(String::from))) {
        return Some(owner);
    }
    plugin_for_command(command).map(String::from)
}

/// Books a finished command (what the user or a view asked for) to its plugin.
pub fn book(command: &str, action: Option<&str>, usage: key_scheduler::Usage, ok: bool) {
    if let Some(plugin) = plugin_for(command, action) {
        if attached() {
            return report(serde_json::json!({"kind": "call", "plugin": plugin, "action": action.unwrap_or(command), "usage": usage, "ok": ok}));
        }
        let trigger = Trigger::Action(action.unwrap_or(command).to_string());
        live().with(|s, now| s.record_call(&plugin, trigger, usage, ok, now)).ok();
    }
}

/// Runs one step of a plugin's background loop in a ledger slot: it waits while the user
/// paused the plugin, while better work fills the background slots, or under critical memory
/// or thermal pressure; idle borrowing gives it more company.
/// The step's checkpoints (`key_store::priority::yield_if_needed`) give the slot back where
/// the ledger asks for it, and wait for it again.
pub fn background<T>(plugin: &str, f: impl FnOnce() -> T) -> T {
    match background_unless(plugin, &|| false, f) {
        Ok(result) => result,
        Err(_) => unreachable!("never gives up"),
    }
}

/// [`background`], unless `give_up` says so while the slot is waited for: the step is handed
/// back unrun (`Err`) and its request withdrawn (the work queue's worker takes an urgent job
/// meanwhile, key-scheduler's `queue`).
pub fn background_unless<T, F: FnOnce() -> T>(plugin: &str, give_up: &dyn Fn() -> bool, f: F) -> Result<T, F> {
    let _held = if attached() {
        let ticket = next_ticket();
        if !await_remote(ticket, plugin, give_up) {
            return Err(f);
        }
        Held::push(Holding::Remote { ticket, plugin: plugin.to_string(), meter: key_scheduler::live::Meter::start() })
    } else {
        match live().permit_unless(plugin, Class::Background, Kind::Work, give_up) {
            Ok(permit) => Held::push(Holding::Local(permit)),
            Err(()) => return Err(f),
        }
    };
    Ok(f())
}

/// Whether a plugin's background work is held now: paused by the user, or no background
/// slot under critical pressure. For loops that hold rather than wait (the indexer).
pub fn holds(plugin: &str) -> bool {
    {
        let state = remote_state();
        if state.attached {
            return state.held.contains(plugin) || state.background_limit == 0;
        }
    }
    live().with(|s, _| s.held(plugin, Class::Background) || s.class_limit(Class::Background) == 0)
}

/// The person scrolled or zoomed a PDF (`processing_interaction`): background work gives way
/// while they read (key-scheduler's `mark_interaction`). The reading signal is this process's
/// own, attached to the kernel or not: it is about this window's reader.
pub fn mark_interaction() {
    live().mark_interaction();
    user_action();
}

/// Whether the person is reading now (a burst of interaction, until a short pause).
pub fn reading() -> bool {
    live().reading()
}

/// A view shows, keeps warm or puts away a database (`scheduler.residency.set`).
pub fn database_residency(database: &str, state: &str) {
    let residency = match state {
        "shown" => Residency::Shown,
        "warm" => Residency::Warm,
        _ => Residency::PutAway,
    };
    if attached() {
        let state = match residency {
            Residency::Shown => "shown",
            Residency::Warm => "warm",
            Residency::PutAway => "putAway",
        };
        return report(serde_json::json!({"kind": "residency", "plugin": "org.key.databases", "target": database, "state": state}));
    }
    live().with(|s, now| s.set_residency("org.key.databases", database, residency, now)).ok();
}

/// Tokens an AI call used, booked to the plugin that made it.
pub fn tokens(plugin: &str, tokens: u64) {
    usage(plugin, key_scheduler::Usage { tokens, ..Default::default() });
}

/// Usage outside a call (AI tokens, indexing's CPU, network bytes), booked to its plugin.
pub fn usage(plugin: &str, usage: key_scheduler::Usage) {
    if usage == key_scheduler::Usage::default() {
        return;
    }
    if attached() {
        report(serde_json::json!({"kind": "usage", "plugin": plugin, "usage": usage}));
    } else {
        live().with(|s, now| s.record(plugin, usage, now)).ok();
    }
}

fn activity() -> Result<Output, String> {
    json_output(live().with(|s, now| s.activity(now)))
}

/// The `scheduler.*` actions.
pub fn dispatch(command: &str, args: &Json) -> Option<Result<Output, String>> {
    let run = |f: &dyn Fn(&mut key_scheduler::Scheduler, u64, &str) -> Result<(), key_scheduler::Error>| -> Result<Output, String> {
        let plugin: String = arg(args, "plugin")?;
        live().with(|s, now| f(s, now, &plugin)).map_err(|e| e.to_string())?;
        activity()
    };
    if command == "scheduler_remote" {
        return Some(remote_command(args));
    }
    // Attached, the kernel's ledger answers the scheduler actions (main routes them there).
    if attached() && command.starts_with("scheduler_") {
        return Some(Err("Key's kernel holds the scheduler's ledger".into()));
    }
    let result = match command {
        "scheduler_activity" => activity(),
        "scheduler_pause" => run(&|s, _, p| s.pause(p)),
        "scheduler_resume" => run(&|s, _, p| s.resume(p)),
        "scheduler_unload" => run(&|s, now, p| s.unload(p, now)),
        "scheduler_limits" => (|| {
            let limits = Limits { call_ms: arg(args, "callMs")?, memory_mb: arg(args, "memoryMb")? };
            run(&|s, _, p| s.set_limits(p, limits))
        })(),
        "scheduler_resident" => (|| {
            let granted: bool = arg(args, "granted")?;
            let budget: Option<ResidentBudget> = arg(args, "budget")?;
            run(&|s, now, p| if granted { s.grant_resident(p, budget.unwrap_or_default(), now) } else { s.revoke_resident(p, now) })
        })(),
        _ => return None,
    };
    Some(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn network_bytes_go_to_the_plugin_or_the_shared_clients_feature() {
        assert_eq!(plugin_for_account("org.key.metadata"), Some("org.key.metadata"));
        assert_eq!(plugin_for_account("web-search.pdf"), Some("org.key.web"));
        assert_eq!(plugin_for_account("feeds"), Some("org.key.feeds"));
        assert_eq!(plugin_for_account("key-reference.preview"), Some("org.key.metadata"));
        assert_eq!(plugin_for_account(key_safe_http::meter::UNATTRIBUTED), None);
    }

    #[test]
    fn an_unloaded_plugin_reaches_its_compiled_in_instance() {
        let seen = Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
        let record = seen.clone();
        on_unload(move |plugin| {
            record.lock().unwrap().push(plugin.to_string());
            plugin == "org.key.test-unload"
        });
        remote_command(&serde_json::json!({"unload": ["org.key.test-unload"]})).unwrap();
        assert!(seen.lock().unwrap().contains(&"org.key.test-unload".to_string()));
        assert_eq!(unloaded(&["org.key.test-unload".into()]), 1);
    }

    #[test]
    fn idle_borrowing_widens_indexing_and_pressure_narrows_it() {
        let floor = Policy::for_machine().background_slots;
        lend_indexing(floor + 4);
        assert!(key_search::meter::width() > 1);
        lend_indexing(1);
        assert_eq!(key_search::meter::width(), 1);
        lend_indexing(0);
        assert_eq!(key_search::meter::width(), 1);
    }

    #[test]
    fn a_job_holds_a_slot_until_it_finishes() {
        let ticket = begin_job("org.key.review");
        assert!(finish_job(ticket, true));
        assert!(!finish_job(ticket, true), "given back once");
    }

    fn call(command: &str, args: Json) -> Json {
        match dispatch(command, &args).unwrap() {
            Ok(Output::Json(json)) => json,
            other => panic!("{command}: {:?}", other.err()),
        }
    }

    fn row<'a>(activity: &'a Json, plugin: &str) -> &'a Json {
        activity["rows"].as_array().unwrap().iter().find(|r| r["plugin"] == plugin).unwrap()
    }

    #[test]
    fn commands_are_booked_to_the_plugins_of_the_layer_map() {
        assert_eq!(plugin_for_command("store_database_window"), Some("org.key.databases"));
        assert_eq!(plugin_for_command("feeds_refresh"), Some("org.key.feeds"));
        // The Inbox is the library's, under its old names too.
        for command in ["inbox_items", "inbox_set", "inbox_counts", "feeds_items", "feeds_mark_read", "feeds_counts"] {
            assert_eq!(plugin_for_command(command), Some("org.key.library"), "{command}");
        }
        assert_eq!(plugin_for_command("store_fill_run_answer"), Some("org.key.fill"));
        for command in ["store_openalex_extra", "store_enrich", "store_refresh_metadata", "store_retraction_check"] {
            assert_eq!(plugin_for_command(command), Some("org.key.metadata"), "{command}");
        }
        assert_eq!(plugin_for_command("store_index_control"), Some("org.key.search"));
        // A package's own commands, by its manifest (`scheduling.commands`).
        assert_eq!(plugin_for_command("web_access_routes"), Some("org.key.access"));
        for command in ["store_reading", "store_reading_event", "store_set_reading_status"] {
            assert_eq!(plugin_for_command(command), Some("org.key.reading"), "{command}");
        }
        for command in ["store_media_get", "store_media_save", "store_media_transcript_attach", "store_media_import_file"] {
            assert_eq!(plugin_for_command(command), Some("org.key.media"), "{command}");
        }
        for command in ["store_notes", "store_note", "store_note_save", "store_note_meta", "store_note_delete"] {
            assert_eq!(plugin_for_command(command), Some("org.key.notes"), "{command}");
        }
        // Files' commands, and the library's file names, mirror and project-folder scans, by their
        // manifests; the host's families name none of them.
        for command in ["file_text_read", "file_text_save", "file_terminal_poll", "file_run", "store_linked_sync", "store_linked_folders", "store_linked_open_pdf"] {
            assert_eq!(plugin_for_command(command), Some("org.key.files"), "{command}");
        }
        for command in ["store_file_naming", "store_file_rename_apply", "store_file_mirror", "store_file_mirror_run"] {
            assert_eq!(plugin_for_command(command), Some("org.key.library"), "{command}");
        }
        // Project folders are the kernel's (plugin-packages.md §32): their scan is no plugin's work.
        assert_eq!(plugin_for_command("workspace_scan_linked_folder"), None);
        // A note's pasted image is the notes' own, not Media's.
        assert_eq!(plugin_for_command("store_note_image_save"), Some("org.key.notes"));
        assert_eq!(plugin_for_command("store_sources"), Some("org.key.library"));
        assert_eq!(plugin_for_command("store_status"), None, "kernel work is not a plugin's");
        assert_eq!(plugin_for_command("scheduler_activity"), None);
        // Packages' commands are booked by their registration: no family names one.
        for plugin in crate::backend::plugins::first_party() {
            for (family, _) in FAMILIES {
                assert!(!plugin.answers(family) && !plugin.commands.contains(family), "{family} is {}'s", plugin.id);
            }
            for command in plugin.commands {
                assert_eq!(plugin_for_command(command), Some(plugin.id), "{command}");
            }
        }
        assert_eq!(plugin_for_command("review_decide"), Some("org.key.review"));
        assert_eq!(plugin_for_command("db_estimate_cancel"), Some("org.key.literature"));
        assert_eq!(plugin_for_command("store_endnote_sync"), Some("org.key.endnote"));
        assert_eq!(plugin_for_command("native_render"), Some("org.key.pdf"));
        // Every family names a registered first-party plugin.
        let known: Vec<String> = key_scheduler::first_party::registrations().into_iter().map(|r| r.plugin).collect();
        for command in ["store_database_x", "store_fill_x", "feeds_poll", "review_x", "store_zotero_x", "store_endnote_x", "store_bib_sync", "store_openalex_extra", "store_index_x", "store_cite_x", "store_canvas", "store_note", "native_render", "store_web_reflow", "web_x", "db_x", "store_x"] {
            let plugin = plugin_for_command(command).unwrap();
            assert!(known.iter().any(|k| k == plugin), "{command} -> {plugin}");
        }
    }

    /// Attaching is process-wide: tests that read the local ledger do not run meanwhile.
    static ATTACH: std::sync::Mutex<()> = std::sync::Mutex::new(());

    fn sent() -> Vec<(String, Json)> {
        SENT.lock().unwrap().clone().unwrap_or_default()
    }

    #[test]
    fn attached_the_host_takes_permits_from_the_kernel_and_reports_to_it() {
        let _guard = ATTACH.lock().unwrap_or_else(|e| e.into_inner());
        *SENT.lock().unwrap() = Some(Vec::new());
        call("scheduler_remote", serde_json::json!({"attach": true, "held": ["org.key.search"], "backgroundLimit": 1}));
        assert!(holds("org.key.search") && !holds("org.key.feeds"), "what the kernel holds");
        assert!(dispatch("scheduler_activity", &serde_json::json!({})).unwrap().is_err(), "the kernel answers the monitor");
        let worker = std::thread::spawn(|| background("org.key.feeds", || 42));
        let request = (0..100)
            .find_map(|_| {
                std::thread::sleep(std::time::Duration::from_millis(20));
                sent().into_iter().find(|(name, _)| name == "scheduler.permit.request").map(|(_, value)| value)
            })
            .expect("the host asks the kernel");
        assert_eq!(request["plugin"], "org.key.feeds");
        std::thread::sleep(std::time::Duration::from_millis(100));
        assert!(!worker.is_finished(), "it waits for the kernel's grant");
        call("scheduler_remote", serde_json::json!({"granted": [request["ticket"]]}));
        assert_eq!(worker.join().unwrap(), 42);
        book("feeds_refresh", None, key_scheduler::Usage { cpu_ms: 3, ..Default::default() }, true);
        tokens("org.key.fill", 5);
        database_residency("remote-db", "shown");
        std::thread::sleep(std::time::Duration::from_millis(100));
        let events = sent();
        let finish = events.iter().find(|(name, _)| name == "scheduler.permit.finish").expect("the slot goes back");
        assert_eq!(finish.1["ticket"], request["ticket"]);
        let reports: Vec<&Json> = events.iter().filter(|(name, _)| name == "scheduler.report").map(|(_, value)| &value["reports"][0]).collect();
        assert!(reports.iter().any(|r| r["kind"] == "call" && r["plugin"] == "org.key.feeds" && r["usage"]["cpuMs"] == 3));
        assert!(reports.iter().any(|r| r["kind"] == "usage" && r["plugin"] == "org.key.fill" && r["usage"]["tokens"] == 5));
        assert!(reports.iter().any(|r| r["kind"] == "residency" && r["target"] == "remote-db" && r["state"] == "shown"));
        // A package asks to run its own job now: main passes it to the kernel as that plugin.
        assert!(run_job_now("org.key.metadata", "lookups"));
        assert!(sent().iter().any(|(name, value)| name == "scheduler.job.run" && value["plugin"] == "org.key.metadata" && value["job"] == "lookups"));
        call("scheduler_remote", serde_json::json!({"attach": false}));
        assert!(!run_job_now("org.key.metadata", "lookups"), "without the kernel's ledger the package runs it itself");
        *SENT.lock().unwrap() = None;
    }

    /// This test's own requests and returns (other tests' background loops run meanwhile).
    fn requests() -> Vec<Json> {
        sent().into_iter().filter(|(name, value)| name == "scheduler.permit.request" && value["plugin"].as_str().is_some_and(|p| p.starts_with("test."))).map(|(_, value)| value).collect()
    }
    fn finished() -> Vec<u64> {
        let mine: Vec<u64> = requests().iter().filter_map(|r| r["ticket"].as_u64()).collect();
        sent().into_iter().filter(|(name, _)| name == "scheduler.permit.finish").filter_map(|(_, value)| value["ticket"].as_u64()).filter(|t| mine.contains(t)).collect()
    }
    fn wait_until(what: &str, mut done: impl FnMut() -> bool) {
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
        while !done() {
            assert!(std::time::Instant::now() < deadline, "{what}");
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
    }

    /// The kernel asks a running slot back (`yield`, a click in another workspace's window):
    /// the background loop gives it back at its next checkpoint and waits for a new one.
    #[test]
    fn a_background_loop_gives_its_slot_back_at_a_checkpoint_when_the_kernel_asks() {
        let _guard = ATTACH.lock().unwrap_or_else(|e| e.into_inner());
        *SENT.lock().unwrap() = Some(Vec::new());
        key_store::priority::set_checkpoint(checkpoint);
        call("scheduler_remote", serde_json::json!({"attach": true, "held": [], "backgroundLimit": 2}));
        let (at_step, step) = std::sync::mpsc::channel();
        let (go, wait) = std::sync::mpsc::channel::<()>();
        let worker = std::thread::spawn(move || {
            key_store::priority::set_thread_class(key_store::priority::Class::Background);
            background("test.checkpoint", move || {
                at_step.send(()).unwrap();
                wait.recv().unwrap();
                key_store::priority::yield_if_needed();
                at_step.send(()).unwrap();
                "done"
            })
        });
        wait_until("the first request", || !requests().is_empty());
        let first = requests()[0]["ticket"].as_u64().unwrap();
        call("scheduler_remote", serde_json::json!({"granted": [first]}));
        step.recv_timeout(std::time::Duration::from_secs(10)).unwrap();
        call("scheduler_remote", serde_json::json!({"yield": [first]}));
        go.send(()).unwrap();
        wait_until("a new slot asked for", || requests().len() == 2);
        assert!(finished().contains(&first), "the slot went back");
        assert!(step.recv_timeout(std::time::Duration::from_millis(150)).is_err(), "it waits for the new slot");
        let second = requests()[1]["ticket"].as_u64().unwrap();
        call("scheduler_remote", serde_json::json!({"granted": [second]}));
        step.recv_timeout(std::time::Duration::from_secs(10)).unwrap();
        assert_eq!(worker.join().unwrap(), "done");
        assert_eq!(finished(), vec![first, second], "each slot given back once");
        call("scheduler_remote", serde_json::json!({"attach": false}));
        *SENT.lock().unwrap() = None;
    }

    /// A step waiting for its slot is handed back unrun when the work queue says an urgent
    /// job wants the worker; its request is withdrawn and a late grant is ignored.
    #[test]
    fn a_wait_for_a_slot_gives_up_when_asked() {
        let _guard = ATTACH.lock().unwrap_or_else(|e| e.into_inner());
        *SENT.lock().unwrap() = Some(Vec::new());
        call("scheduler_remote", serde_json::json!({"attach": true, "held": [], "backgroundLimit": 1}));
        let urgent = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let flag = urgent.clone();
        let worker = std::thread::spawn(move || background_unless("test.give-up", &|| flag.load(std::sync::atomic::Ordering::SeqCst), || 1).is_err());
        wait_until("the request", || !requests().is_empty());
        let ticket = requests()[0]["ticket"].as_u64().unwrap();
        urgent.store(true, std::sync::atomic::Ordering::SeqCst);
        assert!(worker.join().unwrap(), "handed back unrun");
        assert_eq!(finished(), vec![ticket], "the kernel's queued task is withdrawn");
        call("scheduler_remote", serde_json::json!({"granted": [ticket]}));
        assert!(!remote_state().granted.contains(&ticket), "a late grant is not kept");
        // Unattached, the local ledger gives up the same way, and runs it otherwise.
        call("scheduler_remote", serde_json::json!({"attach": false}));
        assert_eq!(background_unless("org.key.metadata", &|| false, || 2).ok(), Some(2));
        *SENT.lock().unwrap() = None;
    }

    #[test]
    fn the_actions_read_and_steer_the_ledger() {
        let _guard = ATTACH.lock().unwrap_or_else(|e| e.into_inner());
        book("feeds_refresh", None, key_scheduler::Usage { cpu_ms: 12, wall_ms: 20, ..Default::default() }, true);
        tokens("org.key.fill", 900);
        // The ledger is the process's: other tests show their databases too.
        database_residency("scheduler-test-db", "shown");
        let activity = call("scheduler_activity", serde_json::json!({}));
        assert!(row(&activity, "org.key.feeds")["cpuMsTotal"].as_u64().unwrap() >= 12);
        assert!(row(&activity, "org.key.fill")["tokens"].as_u64().unwrap() >= 900);
        assert!(row(&activity, "org.key.databases")["views"].as_u64().unwrap() >= 1);
        let paused = call("scheduler_pause", serde_json::json!({"plugin":"org.key.metadata"}));
        assert_eq!(row(&paused, "org.key.metadata")["state"], "paused");
        assert!(holds("org.key.metadata") && !holds("org.key.feeds"));
        call("scheduler_resume", serde_json::json!({"plugin":"org.key.metadata"}));
        let raised = call("scheduler_limits", serde_json::json!({"plugin":"org.key.feeds","callMs":20000,"memoryMb":128}));
        assert_eq!(row(&raised, "org.key.feeds")["limits"]["memoryMb"], 128);
        assert!(dispatch("scheduler_limits", &serde_json::json!({"plugin":"org.key.feeds","callMs":10,"memoryMb":1})).unwrap().is_err());
        assert!(dispatch("scheduler_resident", &serde_json::json!({"plugin":"org.key.feeds","granted":true})).unwrap().is_err(), "it did not ask for a slot");
        assert_eq!(background("org.key.feeds", || 7), 7);
        database_residency("scheduler-test-db", "putAway");
    }
}
