//! Hooks (plugins.md §2.5, §13 Q5/Q6): interception points inside an operation, before it
//! commits, dispatched by the kernel and core plugins.
//!
//! - **Waterfall** hooks pass a value through listeners in order (priority, then install
//!   order); each may rewrite it, answer instead (the operation does not run) or veto.
//! - **Serial** hooks ask listeners in order; each may only let it pass or veto.
//! - **Sandboxed plugins act before the operation only** (Q5): a WASM or worker listener
//!   returns `next(value)`, `answer(value)` or `veto(reason)`; it never holds `next`.
//!   First-party Rust listeners in the same process may wrap the rest of the chain (around).
//! - **Sealed seams are never intercepted** (Q6): `action.run` for `history.*`, `secrets.*`,
//!   `os.dialog.*`, … has no listeners, and no plugin may register a hook that is not in
//!   `HOOKS`.
//! - **Every decision is audited**: each listener's answer, each refusal of a result a
//!   listener may not give, and how the run ended.
//!
//! Out-of-process listeners (main's TypeScript, workers, WASM) are run by main step by step:
//! `begin` names them in order, `step` hands the kernel each answer, and the kernel decides
//! what it means. In-process Rust listeners run through [`run_local`].
use key_plugin_api::{HookDefinition, HookMode, When, hook_definition};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::sync::Arc;

/// One listener's place in a hook's order.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Listener {
    pub plugin: String,
    pub hook: String,
    pub priority: i32,
    /// Install order: ties in priority run in the order plugins registered.
    pub order: u64,
    /// A WASM, worker or webview runtime: before-only.
    pub sandboxed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub when: Option<When>,
    /// Runs in this process (a closure registered through [`Hooks::listen_local`]).
    #[serde(skip)]
    pub local: Option<LocalListener>,
}

/// What a listener answers.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum HookResult {
    /// Go on with this value (a waterfall may rewrite it; a serial hook ignores it).
    Next { value: Value },
    /// Waterfall only: this is the operation's result; the rest does not run.
    Answer { value: Value },
    /// Stop the operation.
    Veto { reason: String },
    /// The listener failed: fail-closed hooks veto, others skip it.
    Error { message: String },
    /// A result after the operation ran: only first-party Rust may wrap, so this is refused
    /// from every out-of-process listener.
    After { value: Value },
}

/// How a run ended.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "outcome", rename_all = "camelCase")]
pub enum Outcome {
    /// Run the operation with this value.
    Continue { value: Value },
    /// Do not run it; this is its result.
    Answered { value: Value, by: String },
    /// Do not run it.
    Vetoed { reason: String, by: String },
}

/// The audit record of one hook decision.
#[derive(Clone, Debug, PartialEq)]
pub struct Step {
    pub plugin: String,
    /// `next`, `answered`, `veto`, `skipped`, `overrun`, `rejected`, `error`.
    pub outcome: &'static str,
    pub detail: Option<String>,
}

type BeforeFn = dyn Fn(&Value) -> HookResult + Send + Sync;
type AroundFn = dyn Fn(Value, &mut dyn FnMut(Value) -> Outcome) -> Outcome + Send + Sync;

/// An in-process listener. Only first-party Rust may register `Around`.
#[derive(Clone)]
pub enum LocalListener {
    Before(Arc<BeforeFn>),
    Around(Arc<AroundFn>),
}

impl std::fmt::Debug for LocalListener {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            LocalListener::Before(_) => "Before",
            LocalListener::Around(_) => "Around",
        })
    }
}

impl PartialEq for LocalListener {
    fn eq(&self, other: &Self) -> bool {
        match (self, other) {
            (LocalListener::Before(a), LocalListener::Before(b)) => Arc::ptr_eq(a, b),
            (LocalListener::Around(a), LocalListener::Around(b)) => Arc::ptr_eq(a, b),
            _ => false,
        }
    }
}

/// A run main is stepping through.
#[derive(Clone, Debug)]
struct Run {
    hook: &'static HookDefinition,
    subject: String,
    caller: String,
    workspace: Option<String>,
    listeners: Vec<String>,
    at: usize,
    value: Value,
    /// The decision an `action.run` run belongs to.
    decision: Option<u64>,
}

/// What `begin` answers.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Begun {
    /// Absent when no listener takes it (nothing to step).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub run: Option<u64>,
    pub hook: String,
    pub mode: HookMode,
    pub budget_ms: u32,
    /// Listeners in the order main must call them.
    pub listeners: Vec<BegunListener>,
    /// The subject belongs to a sealed seam: nothing intercepts it.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub sealed: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BegunListener {
    pub plugin: String,
    pub sandboxed: bool,
}

/// What `step` answers: the next listener to call, or how the run ended.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Stepped {
    pub value: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub done: Option<Outcome>,
}

#[derive(Default)]
pub struct Hooks {
    listeners: Vec<Listener>,
    order: u64,
    runs: BTreeMap<u64, Run>,
    next_run: u64,
}

/// The listeners of `hook` that take `context`, in dispatch order.
fn ordered<'a>(listeners: &'a [Listener], hook: &str, context: &BTreeMap<String, Value>) -> Vec<&'a Listener> {
    let mut list: Vec<&Listener> = listeners.iter().filter(|l| l.hook == hook && l.when.as_ref().is_none_or(|w| w.eval(context).unwrap_or(false))).collect();
    list.sort_by(|a, b| b.priority.cmp(&a.priority).then(a.order.cmp(&b.order)));
    list
}

/// What one listener's answer means for the run: the value to go on with, or the end.
/// Out-of-process listeners never wrap, so `After` is refused from them.
fn judge(def: &HookDefinition, plugin: &str, value: &Value, result: HookResult, elapsed_ms: Option<u64>) -> (Step, Result<Value, Outcome>) {
    let step = |outcome, detail: Option<String>| Step { plugin: plugin.into(), outcome, detail };
    if elapsed_ms.is_some_and(|ms| ms > def.budget_ms as u64) {
        return (step("overrun", Some(format!("over {} ms", def.budget_ms))), Ok(value.clone()));
    }
    let failure = |outcome: &'static str, why: String| {
        if def.fail_closed {
            (step(outcome, Some(why.clone())), Err(Outcome::Vetoed { reason: why, by: plugin.into() }))
        } else {
            (step(outcome, Some(why)), Ok(value.clone()))
        }
    };
    match (def.mode, result) {
        (HookMode::Waterfall, HookResult::Next { value }) => (step("next", None), Ok(value)),
        (HookMode::Serial, HookResult::Next { .. }) => (step("next", None), Ok(value.clone())),
        (HookMode::Waterfall, HookResult::Answer { value }) => (step("answered", None), Err(Outcome::Answered { value, by: plugin.into() })),
        (HookMode::Serial, HookResult::Answer { .. }) => failure("rejected", format!("{} is a serial hook: listeners pass or veto", def.id)),
        (_, HookResult::Veto { reason }) => (step("veto", Some(reason.clone())), Err(Outcome::Vetoed { reason, by: plugin.into() })),
        (_, HookResult::Error { message }) => failure("error", message),
        (_, HookResult::After { .. }) => failure("rejected", "Only first-party Rust listeners may act after an operation".into()),
    }
}

impl Hooks {
    pub fn new() -> Self {
        Hooks::default()
    }

    /// Adds a listener (a manifest's `hooks` entry or a run-time registration).
    pub fn listen(&mut self, plugin: &str, hook: &str, priority: i32, sandboxed: bool, when: Option<When>) -> Result<(), String> {
        if hook_definition(hook).is_none() {
            return Err(format!("{hook} is not a hook"));
        }
        self.order += 1;
        self.listeners.push(Listener { plugin: plugin.into(), hook: hook.into(), priority: priority.clamp(-100, 100), order: self.order, sandboxed, when, local: None });
        Ok(())
    }

    /// Attaches an in-process closure to a plugin's listener for `hook` (adding one when the
    /// manifest declared none). Around needs `may_wrap`: first-party Rust only.
    pub fn listen_local(&mut self, plugin: &str, hook: &str, priority: i32, listener: LocalListener, may_wrap: bool, sandboxed: bool) -> Result<(), String> {
        if matches!(listener, LocalListener::Around(_)) && (!may_wrap || sandboxed) {
            return Err(format!("{plugin} may only act before {hook}: wrapping is for first-party Rust"));
        }
        if let Some(existing) = self.listeners.iter_mut().find(|l| l.plugin == plugin && l.hook == hook) {
            existing.local = Some(listener);
            return Ok(());
        }
        self.listen(plugin, hook, priority, sandboxed, None)?;
        self.listeners.last_mut().expect("just added").local = Some(listener);
        Ok(())
    }

    /// Removes a plugin's listeners (it was turned off), or one hook's.
    pub fn forget(&mut self, plugin: &str, hook: Option<&str>) {
        self.listeners.retain(|l| l.plugin != plugin || hook.is_some_and(|h| h != l.hook));
        self.runs.retain(|_, r| !r.listeners[r.at..].iter().any(|p| p == plugin));
    }

    pub fn list(&self) -> Vec<Listener> {
        let mut all = self.listeners.clone();
        all.sort_by(|a, b| a.hook.cmp(&b.hook).then(b.priority.cmp(&a.priority)).then(a.order.cmp(&b.order)));
        all
    }

    /// Plugins listening to `hook` for `context`, in order.
    pub fn order_of(&self, hook: &str, context: &BTreeMap<String, Value>) -> Vec<String> {
        ordered(&self.listeners, hook, context).into_iter().map(|l| l.plugin.clone()).collect()
    }

    /// Starts a run of the out-of-process listeners of `hook` over `value`.
    #[allow(clippy::too_many_arguments)]
    pub fn begin(&mut self, hook: &str, subject: &str, caller: &str, workspace: Option<&str>, context: &BTreeMap<String, Value>, value: Value, decision: Option<u64>, sealed: bool) -> Result<Begun, String> {
        let def = hook_definition(hook).ok_or_else(|| format!("{hook} is not a hook"))?;
        let mut begun = Begun { run: None, hook: hook.into(), mode: def.mode, budget_ms: def.budget_ms, listeners: Vec::new(), sealed };
        if sealed {
            return Ok(begun);
        }
        let list: Vec<&Listener> = ordered(&self.listeners, hook, context).into_iter().filter(|l| l.local.is_none()).collect();
        if list.is_empty() {
            return Ok(begun);
        }
        begun.listeners = list.iter().map(|l| BegunListener { plugin: l.plugin.clone(), sandboxed: l.sandboxed }).collect();
        self.next_run += 1;
        if self.runs.len() >= 1024
            && let Some(first) = self.runs.keys().next().copied()
        {
            self.runs.remove(&first);
        }
        self.runs.insert(
            self.next_run,
            Run {
                hook: def,
                subject: subject.into(),
                caller: caller.into(),
                workspace: workspace.map(Into::into),
                listeners: list.iter().map(|l| l.plugin.clone()).collect(),
                at: 0,
                value,
                decision,
            },
        );
        begun.run = Some(self.next_run);
        Ok(begun)
    }

    /// One listener's answer, in order. Returns the step to audit and what follows.
    pub fn step(&mut self, run: u64, plugin: &str, result: HookResult, elapsed_ms: Option<u64>) -> Result<(Step, Stepped, RunInfo), String> {
        let r = self.runs.get_mut(&run).ok_or_else(|| format!("No hook run {run}"))?;
        let expected = r.listeners.get(r.at).cloned().ok_or_else(|| format!("Hook run {run} has ended"))?;
        if expected != plugin {
            return Err(format!("{plugin} answered out of order; {expected} is next"));
        }
        let (step, verdict) = judge(r.hook, plugin, &r.value, result, elapsed_ms);
        r.at += 1;
        let info = RunInfo { hook: r.hook.id, subject: r.subject.clone(), caller: r.caller.clone(), workspace: r.workspace.clone(), decision: r.decision };
        let stepped = match verdict {
            Ok(value) => {
                r.value = value.clone();
                match r.listeners.get(r.at) {
                    Some(next) => Stepped { value, next: Some(next.clone()), done: None },
                    None => Stepped { value: value.clone(), next: None, done: Some(Outcome::Continue { value }) },
                }
            }
            Err(end) => Stepped { value: r.value.clone(), next: None, done: Some(end) },
        };
        if stepped.done.is_some() {
            self.runs.remove(&run);
        }
        Ok((step, stepped, info))
    }

    /// Runs `hook` in this process: local listeners directly (Around ones wrap the rest of
    /// the chain), out-of-process ones through `remote` (before-only). Returns the outcome and
    /// every step to audit.
    pub fn run_local(&self, hook: &str, context: &BTreeMap<String, Value>, value: Value, remote: &mut dyn FnMut(&str, &Value) -> HookResult) -> Result<(Outcome, Vec<Step>), String> {
        let def = hook_definition(hook).ok_or_else(|| format!("{hook} is not a hook"))?;
        let list: Vec<Listener> = ordered(&self.listeners, hook, context).into_iter().cloned().collect();
        let mut steps = Vec::new();
        let outcome = chain(def, &list, 0, value, remote, &mut steps);
        Ok((outcome, steps))
    }
}

/// Who a step belongs to, for the audit.
#[derive(Clone, Debug, PartialEq)]
pub struct RunInfo {
    pub hook: &'static str,
    pub subject: String,
    pub caller: String,
    pub workspace: Option<String>,
    pub decision: Option<u64>,
}

fn chain(def: &HookDefinition, list: &[Listener], at: usize, value: Value, remote: &mut dyn FnMut(&str, &Value) -> HookResult, steps: &mut Vec<Step>) -> Outcome {
    let Some(listener) = list.get(at) else { return Outcome::Continue { value } };
    match &listener.local {
        Some(LocalListener::Around(f)) => {
            let f = f.clone();
            let plugin = listener.plugin.clone();
            let mut inner = Vec::new();
            let mut next = |v: Value| chain(def, list, at + 1, v, remote, &mut inner);
            let outcome = f(value, &mut next);
            steps.push(Step { plugin, outcome: "around", detail: None });
            steps.append(&mut inner);
            outcome
        }
        Some(LocalListener::Before(f)) => {
            let (step, verdict) = judge(def, &listener.plugin, &value, f(&value), None);
            steps.push(step);
            match verdict {
                Ok(v) => chain(def, list, at + 1, v, remote, steps),
                Err(end) => end,
            }
        }
        None => {
            let (step, verdict) = judge(def, &listener.plugin, &value, remote(&listener.plugin, &value), None);
            steps.push(step);
            match verdict {
                Ok(v) => chain(def, list, at + 1, v, remote, steps),
                Err(end) => end,
            }
        }
    }
}
