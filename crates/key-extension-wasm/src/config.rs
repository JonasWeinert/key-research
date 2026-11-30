use std::time::Duration;

use crate::{WasmDiagnostic, WasmDiagnosticCode, WasmStage};

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WasmRuntimeLimits {
    pub maximum_component_bytes: usize,
    pub maximum_memory_bytes: usize,
    pub maximum_table_elements: usize,
    pub maximum_instances: usize,
    pub maximum_memories: usize,
    pub maximum_tables: usize,
    pub maximum_host_resources: usize,
    pub maximum_host_calls_per_invocation: u64,
    pub maximum_input_bytes: usize,
    pub maximum_output_bytes: usize,
    pub maximum_effects_per_event: usize,
    /// Immutable calls waiting for one component worker. Snapshot and
    /// capability events are latest-wins coalesced before this bound applies.
    pub maximum_pending_events: usize,
    /// Completed guest updates retained until the semantic host polls them.
    pub maximum_pending_results: usize,
    pub fuel_per_invocation: u64,
    pub epoch_ticks_per_invocation: u64,
    pub epoch_tick_interval: Duration,
    pub maximum_wasm_stack_bytes: usize,
}

/// The epoch interval the plugin host's engine ticks at; deadlines are counted in these.
pub const EPOCH_TICK: Duration = Duration::from_millis(10);
/// Fuel per millisecond of a call's time limit: a deterministic ceiling near what Cranelift
/// code executes in that time, so a hot loop ends on fuel and a slow one on the deadline.
pub const FUEL_PER_MS: u64 = 400_000;

impl Default for WasmRuntimeLimits {
    /// K3's default safety limits: 5 s per call, 32 MB per instance.
    fn default() -> Self {
        Self::for_safety_limits(5_000, 32)
    }
}

impl WasmRuntimeLimits {
    /// The sandbox for K3's per-plugin safety limits (`key_scheduler::Limits`: wall time per
    /// call and memory per instance), which the person can raise.
    #[must_use]
    pub fn for_safety_limits(call_ms: u32, memory_mb: u32) -> Self {
        let call_ms = u64::from(call_ms.max(1));
        let tick_ms = u64::try_from(EPOCH_TICK.as_millis()).unwrap_or(10);
        Self {
            maximum_component_bytes: 32 * 1024 * 1024,
            maximum_memory_bytes: usize::try_from(u64::from(memory_mb.max(1)) << 20).unwrap_or(usize::MAX),
            maximum_table_elements: 100_000,
            maximum_instances: 16,
            maximum_memories: 4,
            maximum_tables: 8,
            maximum_host_resources: 1_024,
            maximum_host_calls_per_invocation: 4_096,
            maximum_input_bytes: 8 * 1024 * 1024 + 64 * 1024,
            maximum_output_bytes: 1024 * 1024,
            maximum_effects_per_event: 32,
            maximum_pending_events: 4,
            maximum_pending_results: 4,
            fuel_per_invocation: call_ms.saturating_mul(FUEL_PER_MS),
            epoch_ticks_per_invocation: call_ms.div_ceil(tick_ms).max(1),
            epoch_tick_interval: EPOCH_TICK,
            maximum_wasm_stack_bytes: 1024 * 1024,
        }
    }

    pub fn validate(&self) -> Result<(), WasmDiagnostic> {
        let positive = [
            ("maximum_component_bytes", self.maximum_component_bytes),
            ("maximum_memory_bytes", self.maximum_memory_bytes),
            ("maximum_table_elements", self.maximum_table_elements),
            ("maximum_instances", self.maximum_instances),
            ("maximum_memories", self.maximum_memories),
            ("maximum_tables", self.maximum_tables),
            ("maximum_host_resources", self.maximum_host_resources),
            ("maximum_input_bytes", self.maximum_input_bytes),
            ("maximum_output_bytes", self.maximum_output_bytes),
            ("maximum_effects_per_event", self.maximum_effects_per_event),
            ("maximum_pending_events", self.maximum_pending_events),
            ("maximum_pending_results", self.maximum_pending_results),
            ("maximum_wasm_stack_bytes", self.maximum_wasm_stack_bytes),
        ];
        if let Some((name, _)) = positive.into_iter().find(|(_, value)| *value == 0) {
            return Err(configuration(format!("{name} must be greater than zero")));
        }
        if self.maximum_host_calls_per_invocation == 0 {
            return Err(configuration(
                "maximum_host_calls_per_invocation must be greater than zero",
            ));
        }
        if self.fuel_per_invocation == 0 {
            return Err(configuration(
                "fuel_per_invocation must be greater than zero",
            ));
        }
        if self.epoch_ticks_per_invocation == 0 || self.epoch_tick_interval.is_zero() {
            return Err(configuration(
                "epoch deadline and tick interval must be greater than zero",
            ));
        }
        if self.maximum_output_bytes > self.maximum_memory_bytes {
            return Err(configuration("the output limit cannot exceed the per-memory limit"));
        }
        const MAXIMUM_TRANSPORT_MAILBOX_BYTES: usize = 128 * 1024 * 1024;
        let retained_transport_bytes = self
            .maximum_pending_events
            .checked_add(1)
            .and_then(|events| events.checked_mul(self.maximum_input_bytes))
            .and_then(|events| {
                self.maximum_pending_results
                    .checked_mul(self.maximum_output_bytes)
                    .and_then(|results| events.checked_add(results))
            })
            .ok_or_else(|| configuration("transport mailbox byte budget overflowed"))?;
        if retained_transport_bytes > MAXIMUM_TRANSPORT_MAILBOX_BYTES {
            return Err(configuration(format!(
                "transport mailboxes may retain at most {MAXIMUM_TRANSPORT_MAILBOX_BYTES} bytes"
            )));
        }
        Ok(())
    }

    #[must_use]
    pub fn approximate_deadline(&self) -> Duration {
        self.epoch_tick_interval
            .saturating_mul(u32::try_from(self.epoch_ticks_per_invocation).unwrap_or(u32::MAX))
    }
}

fn configuration(message: impl Into<String>) -> WasmDiagnostic {
    WasmDiagnostic::new(
        WasmDiagnosticCode::InvalidConfiguration,
        WasmStage::Configuration,
        message,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_are_bounded_and_coherent() {
        let limits = WasmRuntimeLimits::default();
        limits.validate().unwrap();
        assert_eq!(limits.approximate_deadline(), Duration::from_secs(5));
        assert_eq!(limits.maximum_memory_bytes, 32 << 20);
        assert!(limits.maximum_output_bytes < limits.maximum_memory_bytes);
        let raised = WasmRuntimeLimits::for_safety_limits(20_000, 256);
        raised.validate().unwrap();
        assert_eq!(raised.approximate_deadline(), Duration::from_secs(20));
        assert!(raised.fuel_per_invocation > limits.fuel_per_invocation);
    }

    #[test]
    fn rejects_output_larger_than_linear_memory() {
        let limits = WasmRuntimeLimits {
            maximum_output_bytes: 2,
            maximum_memory_bytes: 1,
            ..WasmRuntimeLimits::default()
        };
        assert_eq!(
            limits.validate().unwrap_err().code,
            WasmDiagnosticCode::InvalidConfiguration
        );
    }

    #[test]
    fn rejects_unbounded_host_side_transport_mailboxes() {
        let limits = WasmRuntimeLimits {
            maximum_pending_events: 1_000_000,
            ..WasmRuntimeLimits::default()
        };
        assert_eq!(
            limits.validate().unwrap_err().code,
            WasmDiagnosticCode::InvalidConfiguration
        );
    }
}
