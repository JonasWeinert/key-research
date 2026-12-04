//! What each plugin costs: CPU, memory, network bytes, AI tokens, wake-ups and resident time,
//! totals and per-minute buckets for the last hour; and the per-call safety limits the user
//! can raise per plugin (plugins.md §13 Q7: limits stop runaways, they are not resource caps).
use crate::{Error, Ms, Scheduler};
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;

/// Usage to book to a plugin.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub cpu_ms: u64,
    pub wall_ms: u64,
    pub net_bytes: u64,
    pub tokens: u64,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Totals {
    pub cpu_ms: u64,
    pub wall_ms: u64,
    pub net_bytes: u64,
    pub tokens: u64,
    pub wakeups: u64,
    pub calls: u64,
    pub errors: u64,
    /// Calls stopped at a safety limit.
    pub overruns: u64,
    pub resident_ms: u64,
    pub memory_bytes: u64,
    pub peak_memory_bytes: u64,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct Minute {
    pub minute: u64,
    pub cpu_ms: u64,
    pub wakeups: u64,
    pub overruns: u64,
    pub tokens: u64,
    pub net_bytes: u64,
}

pub(crate) fn minute_mut(minutes: &mut VecDeque<Minute>, now: Ms) -> &mut Minute {
    let minute = now / 60_000;
    if minutes.back().is_none_or(|m| m.minute != minute) {
        minutes.push_back(Minute { minute, ..Minute::default() });
    }
    while minutes.front().is_some_and(|m| m.minute + 60 <= minute) {
        minutes.pop_front();
    }
    minutes.back_mut().expect("pushed")
}

/// Sums over the minutes since `since_minutes` ago.
pub(crate) fn window(minutes: &VecDeque<Minute>, now: Ms, span_minutes: u64) -> Minute {
    let current = now / 60_000;
    minutes.iter().filter(|m| m.minute + span_minutes > current).fold(Minute::default(), |acc, m| Minute {
        minute: current,
        cpu_ms: acc.cpu_ms + m.cpu_ms,
        wakeups: acc.wakeups + m.wakeups,
        overruns: acc.overruns + m.overruns,
        tokens: acc.tokens + m.tokens,
        net_bytes: acc.net_bytes + m.net_bytes,
    })
}

/// Per-call safety limits: wall time per call (a worker's wall time, a WASM epoch deadline)
/// and memory per instance (as `key-extension-wasm` sets). Enforced on sandboxed runtimes.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Limits {
    pub call_ms: u32,
    pub memory_mb: u32,
}

impl Default for Limits {
    fn default() -> Self {
        Self { call_ms: 5_000, memory_mb: 32 }
    }
}

/// A call over a safety limit.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", tag = "limit")]
pub enum Overrun {
    Time { ms: u64, limit_ms: u32 },
    Memory { bytes: u64, limit_mb: u32 },
}

impl Scheduler {
    /// A host waited its patience for a permit for `plugin` and ran the work anyway (a kernel
    /// that does not answer must not stall a host's loops). The monitor shows it.
    pub fn record_permit_fallback(&mut self, plugin: &str, now: Ms) -> Result<(), Error> {
        let account = self.account_mut(plugin)?;
        account.permit_fallbacks.push_back(now);
        while account.permit_fallbacks.front().is_some_and(|at| now.saturating_sub(*at) > 3_600_000) || account.permit_fallbacks.len() > 64 {
            account.permit_fallbacks.pop_front();
        }
        Ok(())
    }

    /// Books usage to a plugin (a finished task, network bytes from `net`, tokens from an AI call).
    pub fn record(&mut self, plugin: &str, usage: Usage, now: Ms) -> Result<(), Error> {
        let account = self.account_mut(plugin)?;
        account.totals.cpu_ms += usage.cpu_ms;
        account.totals.wall_ms += usage.wall_ms;
        account.totals.net_bytes += usage.net_bytes;
        account.totals.tokens += usage.tokens;
        let minute = minute_mut(&mut account.minutes, now);
        minute.cpu_ms += usage.cpu_ms;
        minute.tokens += usage.tokens;
        minute.net_bytes += usage.net_bytes;
        Ok(())
    }

    /// A call that ran outside the task queue (a host command for the user): activates its
    /// plugin and books it.
    pub fn record_call(&mut self, plugin: &str, trigger: crate::Trigger, usage: Usage, ok: bool, now: Ms) -> Result<(), Error> {
        self.activate(plugin, trigger, now)?;
        self.record(plugin, usage, now)?;
        let account = self.account_mut(plugin)?;
        account.totals.calls += 1;
        if !ok {
            account.totals.errors += 1;
        }
        Ok(())
    }

    /// The plugin's instance memory now (from its runtime).
    pub fn set_memory(&mut self, plugin: &str, bytes: u64) -> Result<(), Error> {
        let account = self.account_mut(plugin)?;
        account.totals.memory_bytes = bytes;
        account.totals.peak_memory_bytes = account.totals.peak_memory_bytes.max(bytes);
        Ok(())
    }

    /// Raises a plugin's safety limits (or resets them with the defaults). Never below them.
    pub fn set_limits(&mut self, plugin: &str, limits: Limits) -> Result<(), Error> {
        let default = Limits::default();
        if limits.call_ms < default.call_ms || limits.memory_mb < default.memory_mb {
            return Err(Error::BelowDefault);
        }
        self.account_mut(plugin)?.limits = limits;
        Ok(())
    }

    /// Checks a call against the plugin's limits; an overrun is counted and answered so the
    /// runtime stops the call. Compiled-in plugins are measured, never stopped.
    pub fn check_call(&mut self, plugin: &str, wall_ms: u64, memory_bytes: u64, now: Ms) -> Result<Option<Overrun>, Error> {
        let account = self.account_mut(plugin)?;
        let limits = account.limits;
        let overrun = if wall_ms > u64::from(limits.call_ms) {
            Some(Overrun::Time { ms: wall_ms, limit_ms: limits.call_ms })
        } else if memory_bytes > u64::from(limits.memory_mb) << 20 {
            Some(Overrun::Memory { bytes: memory_bytes, limit_mb: limits.memory_mb })
        } else {
            None
        };
        if overrun.is_some() && account.registration.sandboxed {
            account.totals.overruns += 1;
            minute_mut(&mut account.minutes, now).overruns += 1;
            return Ok(overrun);
        }
        Ok(None)
    }
}
