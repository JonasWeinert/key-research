//! The sandbox every Key WASM plugin runs in: one wasmtime engine with the component model,
//! fuel and epoch interruption, per-instance memory limits and an empty linker. Hosts add
//! only the interfaces a plugin's grants allow (`key-plugin-host`); nothing ambient
//! (filesystem, sockets, environment, clocks) is ever linked here.
use std::{
    fmt,
    sync::{Arc, Condvar, Mutex},
    thread::{self, JoinHandle},
};

use wasmtime::{
    Config, Engine, ResourceLimiter, Store, StoreLimits, StoreLimitsBuilder, Trap,
    component::{Component, Linker},
};

use crate::{WasmDiagnostic, WasmDiagnosticCode, WasmRuntimeLimits, WasmStage};

/// A shared engine and its epoch ticker. Cheap to clone.
#[derive(Clone)]
pub struct WasmRuntime {
    inner: Arc<RuntimeInner>,
}

struct RuntimeInner {
    engine: Engine,
    ticker: EpochTicker,
}

impl fmt::Debug for WasmRuntime {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.debug_struct("WasmRuntime").finish_non_exhaustive()
    }
}

impl WasmRuntime {
    /// `tick` is the epoch interval; per-call deadlines are counted in ticks.
    pub fn new(tick: std::time::Duration, maximum_wasm_stack_bytes: usize) -> Result<Self, WasmDiagnostic> {
        if tick.is_zero() || maximum_wasm_stack_bytes == 0 {
            return Err(WasmDiagnostic::new(
                WasmDiagnosticCode::InvalidConfiguration,
                WasmStage::Configuration,
                "epoch tick and stack size must be greater than zero",
            ));
        }
        let mut config = Config::new();
        config
            .wasm_component_model(true)
            .consume_fuel(true)
            .epoch_interruption(true)
            .max_wasm_stack(maximum_wasm_stack_bytes);
        let engine = Engine::new(&config).map_err(|error| {
            WasmDiagnostic::new(
                WasmDiagnosticCode::InvalidConfiguration,
                WasmStage::Configuration,
                error.to_string(),
            )
        })?;
        let ticker = EpochTicker::new(engine.clone(), tick)?;
        Ok(Self { inner: Arc::new(RuntimeInner { engine, ticker }) })
    }

    #[must_use]
    pub fn engine(&self) -> &Engine {
        &self.inner.engine
    }

    /// Compiles a component's bytes. Nothing runs.
    pub fn compile(&self, bytes: &[u8], limits: &WasmRuntimeLimits) -> Result<Component, WasmDiagnostic> {
        if bytes.len() > limits.maximum_component_bytes {
            return Err(WasmDiagnostic::new(
                WasmDiagnosticCode::ComponentTooLarge,
                WasmStage::Validation,
                format!("component is {} bytes; limit is {} bytes", bytes.len(), limits.maximum_component_bytes),
            ));
        }
        Component::new(&self.inner.engine, bytes).map_err(|error| map_wasmtime_error(error, WasmStage::Compilation))
    }

    /// A linker with nothing in it.
    #[must_use]
    pub fn linker<T: 'static>(&self) -> Linker<Sandboxed<T>> {
        Linker::new(&self.inner.engine)
    }

    /// A store for one instance, bounded by `limits`. `host` is the host's own per-instance state.
    pub fn store<T: 'static>(&self, limits: &WasmRuntimeLimits, host: T) -> Store<Sandboxed<T>> {
        let store_limits = StoreLimitsBuilder::new()
            .memory_size(limits.maximum_memory_bytes)
            .table_elements(limits.maximum_table_elements)
            .instances(limits.maximum_instances)
            .memories(limits.maximum_memories)
            .tables(limits.maximum_tables)
            .trap_on_grow_failure(true)
            .build();
        let mut store = Store::new(
            &self.inner.engine,
            Sandboxed { store_limits: Metered { inner: store_limits, memory_bytes: 0 }, budget: InvocationBudget::new(limits), limits: limits.clone(), host },
        );
        store.limiter(|state| &mut state.store_limits);
        store
    }

    /// Starts one guest call: fresh fuel, a fresh wall-clock deadline and host-call budget.
    /// Keep the returned guard alive for the whole call.
    pub fn begin_call<T>(&self, store: &mut Store<Sandboxed<T>>) -> Result<ActiveEpochCall, WasmDiagnostic> {
        let limits = store.data().limits.clone();
        store.data_mut().budget.begin_invocation();
        store.set_fuel(limits.fuel_per_invocation).map_err(|error| {
            WasmDiagnostic::new(WasmDiagnosticCode::InvalidConfiguration, WasmStage::Configuration, error.to_string())
        })?;
        store.set_epoch_deadline(limits.epoch_ticks_per_invocation);
        store.epoch_deadline_trap();
        Ok(self.inner.ticker.enter())
    }

    /// Advances the epoch by hand (deterministic tests).
    pub fn increment_epoch(&self) {
        self.inner.engine.increment_epoch();
    }
}

/// A store's data: the sandbox's own limits and budget, and the host's state.
pub struct Sandboxed<T> {
    store_limits: Metered,
    pub budget: InvocationBudget,
    pub limits: WasmRuntimeLimits,
    pub host: T,
}

impl<T> Sandboxed<T> {
    #[must_use]
    pub fn limits(&self) -> &WasmRuntimeLimits {
        &self.limits
    }

    /// Linear memory the instance holds now (every memory it grew), for the activity ledger.
    #[must_use]
    pub fn memory_bytes(&self) -> usize {
        self.store_limits.memory_bytes
    }
}

/// wasmtime's store limits, counting the memory they allowed.
struct Metered {
    inner: StoreLimits,
    memory_bytes: usize,
}

impl ResourceLimiter for Metered {
    fn memory_growing(&mut self, current: usize, desired: usize, maximum: Option<usize>) -> wasmtime::Result<bool> {
        let allowed = self.inner.memory_growing(current, desired, maximum)?;
        if allowed {
            self.memory_bytes = self.memory_bytes.saturating_add(desired.saturating_sub(current));
        }
        Ok(allowed)
    }
    fn memory_grow_failed(&mut self, error: wasmtime::Error) -> wasmtime::Result<()> {
        self.inner.memory_grow_failed(error)
    }
    fn table_growing(&mut self, current: usize, desired: usize, maximum: Option<usize>) -> wasmtime::Result<bool> {
        self.inner.table_growing(current, desired, maximum)
    }
    fn table_grow_failed(&mut self, error: wasmtime::Error) -> wasmtime::Result<()> {
        self.inner.table_grow_failed(error)
    }
    fn instances(&self) -> usize {
        self.inner.instances()
    }
    fn tables(&self) -> usize {
        self.inner.tables()
    }
    fn memories(&self) -> usize {
        self.inner.memories()
    }
}

#[derive(Clone, Debug)]
pub struct InvocationBudget {
    maximum_host_calls: u64,
    maximum_resources: usize,
    host_calls: u64,
    live_resources: usize,
}

impl InvocationBudget {
    #[must_use]
    pub fn new(limits: &WasmRuntimeLimits) -> Self {
        Self {
            maximum_host_calls: limits.maximum_host_calls_per_invocation,
            maximum_resources: limits.maximum_host_resources,
            host_calls: 0,
            live_resources: 0,
        }
    }

    pub fn begin_invocation(&mut self) {
        self.host_calls = 0;
    }

    pub fn charge_host_call(&mut self) -> Result<(), WasmDiagnostic> {
        self.host_calls = self.host_calls.saturating_add(1);
        if self.host_calls > self.maximum_host_calls {
            return Err(WasmDiagnostic::new(
                WasmDiagnosticCode::HostCallLimitExceeded,
                WasmStage::Invocation,
                format!("host-call limit of {} exceeded", self.maximum_host_calls),
            ));
        }
        Ok(())
    }

    pub fn acquire_resource(&mut self) -> Result<(), WasmDiagnostic> {
        if self.live_resources >= self.maximum_resources {
            return Err(WasmDiagnostic::new(
                WasmDiagnosticCode::ResourceLimitExceeded,
                WasmStage::Invocation,
                format!("host-resource limit of {} exceeded", self.maximum_resources),
            ));
        }
        self.live_resources += 1;
        Ok(())
    }

    pub fn release_resource(&mut self) {
        self.live_resources = self.live_resources.saturating_sub(1);
    }

    #[must_use]
    pub const fn host_calls(&self) -> u64 {
        self.host_calls
    }

    #[must_use]
    pub const fn live_resources(&self) -> usize {
        self.live_resources
    }
}

pub fn map_wasmtime_error(error: wasmtime::Error, stage: WasmStage) -> WasmDiagnostic {
    let message = format!("{error:#}");
    let code = match error.downcast_ref::<Trap>() {
        Some(Trap::OutOfFuel) => WasmDiagnosticCode::FuelExhausted,
        Some(Trap::Interrupt) => WasmDiagnosticCode::DeadlineExceeded,
        Some(_) => WasmDiagnosticCode::Trap,
        None if message.contains("memory")
            && (message.contains("limit") || message.contains("growing")) =>
        {
            WasmDiagnosticCode::MemoryLimitExceeded
        }
        None if message.contains("table")
            && (message.contains("limit") || message.contains("growing")) =>
        {
            WasmDiagnosticCode::TableLimitExceeded
        }
        None if stage == WasmStage::Instantiation
            && (message.contains("unknown import")
                || message.contains("import") && message.contains("not defined")
                || message.contains("imports function")
                    && message.contains("implementation is missing")) =>
        {
            WasmDiagnosticCode::MissingImport
        }
        None if stage == WasmStage::Instantiation => WasmDiagnosticCode::InstantiationFailed,
        None => WasmDiagnosticCode::InvalidComponent,
    };
    WasmDiagnostic::new(code, stage, message)
}

pub(crate) struct EpochTicker {
    state: Arc<(Mutex<EpochState>, Condvar)>,
    thread: Mutex<Option<JoinHandle<()>>>,
}

#[derive(Default)]
struct EpochState {
    active_calls: usize,
    stop: bool,
}

impl EpochTicker {
    fn new(engine: Engine, interval: std::time::Duration) -> Result<Self, WasmDiagnostic> {
        let state = Arc::new((Mutex::new(EpochState::default()), Condvar::new()));
        let thread_state = Arc::clone(&state);
        let handle = thread::Builder::new()
            .name("key-wasm-epoch".into())
            .spawn(move || epoch_loop(&engine, &thread_state, interval))
            .map_err(|error| {
                WasmDiagnostic::new(
                    WasmDiagnosticCode::InvalidConfiguration,
                    WasmStage::Configuration,
                    format!("could not start epoch timer: {error}"),
                )
            })?;
        Ok(Self {
            state,
            thread: Mutex::new(Some(handle)),
        })
    }

    fn enter(&self) -> ActiveEpochCall {
        let (lock, condition) = &*self.state;
        let mut state = lock
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        state.active_calls += 1;
        condition.notify_one();
        drop(state);
        ActiveEpochCall {
            state: Arc::clone(&self.state),
        }
    }
}

impl Drop for EpochTicker {
    fn drop(&mut self) {
        let (lock, condition) = &*self.state;
        let mut state = lock
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        state.stop = true;
        condition.notify_one();
        drop(state);
        if let Some(handle) = self
            .thread
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .take()
        {
            let _ = handle.join();
        }
    }
}

/// While held, the engine's epoch advances (the wall-clock deadline runs).
pub struct ActiveEpochCall {
    state: Arc<(Mutex<EpochState>, Condvar)>,
}

impl Drop for ActiveEpochCall {
    fn drop(&mut self) {
        let (lock, condition) = &*self.state;
        let mut state = lock
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        state.active_calls = state.active_calls.saturating_sub(1);
        condition.notify_one();
    }
}

fn epoch_loop(
    engine: &Engine,
    shared: &(Mutex<EpochState>, Condvar),
    interval: std::time::Duration,
) {
    let (lock, condition) = shared;
    let mut state = lock
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    loop {
        while state.active_calls == 0 && !state.stop {
            state = condition
                .wait(state)
                .unwrap_or_else(std::sync::PoisonError::into_inner);
        }
        if state.stop {
            return;
        }
        let (next, timeout) = condition
            .wait_timeout(state, interval)
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        state = next;
        if state.stop {
            return;
        }
        if timeout.timed_out() && state.active_calls > 0 {
            drop(state);
            engine.increment_epoch();
            state = lock
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn host_call_and_resource_budgets_are_independent() {
        let limits = WasmRuntimeLimits {
            maximum_host_calls_per_invocation: 1,
            maximum_host_resources: 1,
            ..WasmRuntimeLimits::default()
        };
        let mut budget = InvocationBudget::new(&limits);
        budget.charge_host_call().unwrap();
        assert_eq!(
            budget.charge_host_call().unwrap_err().code,
            WasmDiagnosticCode::HostCallLimitExceeded
        );
        budget.acquire_resource().unwrap();
        assert_eq!(
            budget.acquire_resource().unwrap_err().code,
            WasmDiagnosticCode::ResourceLimitExceeded
        );
        budget.begin_invocation();
        assert_eq!(budget.host_calls(), 0);
        assert_eq!(budget.live_resources(), 1);
        budget.release_resource();
        assert_eq!(budget.live_resources(), 0);
    }
}
