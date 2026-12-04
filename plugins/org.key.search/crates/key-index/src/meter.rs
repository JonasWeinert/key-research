//! Indexing's CPU on the scheduler's ledger, and the width idle borrowing lends it.
//!
//! Every key-index thread (bulk reading, embedding, the opened-document lane and the extra
//! readers idle borrowing adds) books the CPU time it used to one process-wide counter; the
//! host takes it every few seconds and reports it to the ledger as `org.key.search`'s usage
//! (`take_cpu_ms`). The thread's own CPU clock is read, so waiting and sleeping cost nothing.
//!
//! The width is how many documents bulk indexing reads at once. It is 1, and the host widens it
//! while the ledger lends background work spare capacity (the person is away, the Mac is on
//! power, cool and has memory to spare). Pause, the power policy's hold and pressure still stop
//! the extra readers: they end at their next document.
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};

/// The most documents bulk indexing reads at once, however much the Mac lends.
pub const MAX_WIDTH: usize = 3;

static CPU_US: AtomicU64 = AtomicU64::new(0);
static WIDTH: AtomicUsize = AtomicUsize::new(1);

/// CPU time this thread has used, in microseconds (0 where the clock is not available).
pub fn thread_cpu_us() -> u64 {
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    {
        #[repr(C)]
        struct Timespec {
            tv_sec: i64,
            tv_nsec: i64,
        }
        unsafe extern "C" {
            fn clock_gettime(clock: i32, tp: *mut Timespec) -> i32;
        }
        #[cfg(target_os = "macos")]
        const CLOCK_THREAD_CPUTIME_ID: i32 = 16;
        #[cfg(target_os = "linux")]
        const CLOCK_THREAD_CPUTIME_ID: i32 = 3;
        let mut t = Timespec { tv_sec: 0, tv_nsec: 0 };
        // SAFETY: `t` is a valid, writable timespec for the duration of the call.
        if unsafe { clock_gettime(CLOCK_THREAD_CPUTIME_ID, &mut t) } == 0 {
            return (t.tv_sec.max(0) as u64) * 1_000_000 + (t.tv_nsec.max(0) as u64) / 1_000;
        }
    }
    0
}

/// Books a thread's CPU as it goes: `book` adds what was used since the last call.
pub struct ThreadMeter {
    last: u64,
}

impl ThreadMeter {
    pub fn start() -> Self {
        Self { last: thread_cpu_us() }
    }

    pub fn book(&mut self) {
        let now = thread_cpu_us();
        CPU_US.fetch_add(now.saturating_sub(self.last), Ordering::Relaxed);
        self.last = now;
    }
}

impl Drop for ThreadMeter {
    fn drop(&mut self) {
        self.book();
    }
}

/// The CPU indexing used since the last call, in milliseconds (the rest carries over).
pub fn take_cpu_ms() -> u64 {
    let mut taken = 0;
    let _ = CPU_US.fetch_update(Ordering::Relaxed, Ordering::Relaxed, |us| {
        taken = us / 1_000;
        Some(us % 1_000)
    });
    taken
}

/// Sets how many documents bulk indexing may read at once (1 to [`MAX_WIDTH`]).
pub fn set_width(width: usize) {
    WIDTH.store(width.clamp(1, MAX_WIDTH), Ordering::SeqCst);
}

pub fn width() -> usize {
    WIDTH.load(Ordering::SeqCst)
}

/// Whether the ledger lends background work spare capacity now (the person is away, the Mac
/// is on power, cool and has memory to spare): the layout model's refinement runs only then.
pub fn lending() -> bool {
    width() > 1
}

/// Indexers paused by the person (each counts once while paused).
static PAUSED: AtomicUsize = AtomicUsize::new(0);

/// The message a background run of the layout model ends with when it is put off (the Mac
/// stopped lending capacity, indexing was paused, or `KEY_LAYOUT_REFINE=off`): not a failure,
/// the document is analysed with the model again later.
pub const PUT_OFF: &str = "the layout model's background work was put off until the Mac is idle";

/// An indexer was paused (`true`) or resumed (`false`) by the person.
pub fn paused_changed(paused: bool) {
    if paused {
        PAUSED.fetch_add(1, Ordering::SeqCst);
    } else {
        let _ = PAUSED.fetch_update(Ordering::SeqCst, Ordering::SeqCst, |n| n.checked_sub(1));
    }
}

/// Whether the layout model may run as background work now (the refinement lane, and a
/// document the person moved on from while the model read it): only while the Mac lends idle
/// capacity and no indexing is paused. `KEY_LAYOUT_REFINE=always` drops the lending condition,
/// `off` never allows it. The host ends such a helper as soon as this turns false, so the
/// model's memory goes back when the person returns.
pub fn background_model_allowed() -> bool {
    model_allowed(PAUSED.load(Ordering::SeqCst), std::env::var("KEY_LAYOUT_REFINE").ok().as_deref(), lending())
}

fn model_allowed(paused: usize, mode: Option<&str>, lending: bool) -> bool {
    paused == 0
        && match mode {
            Some("off") => false,
            Some("always") => true,
            _ => lending,
        }
}

/// The width for the ledger's background limit: 1 normally; while the ledger lends more
/// background slots than its own floor (`floor`), one more reader per extra slot.
pub fn width_for(background_limit: usize, floor: usize) -> usize {
    (1 + background_limit.saturating_sub(floor.max(1))).clamp(1, MAX_WIDTH)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_busy_thread_books_its_cpu_and_borrowing_widens_indexing() {
        take_cpu_ms();
        let mut meter = ThreadMeter::start();
        let start = std::time::Instant::now();
        let mut x = 0u64;
        while start.elapsed() < std::time::Duration::from_millis(30) {
            x = x.wrapping_mul(31).wrapping_add(7);
        }
        std::hint::black_box(x);
        meter.book();
        std::thread::sleep(std::time::Duration::from_millis(20));
        meter.book();
        let ms = take_cpu_ms();
        assert!((15..200).contains(&ms), "booked {ms} ms");
        assert_eq!(width_for(1, 1), 1);
        assert_eq!(width_for(0, 1), 1);
        assert_eq!(width_for(2, 1), 2);
        assert_eq!(width_for(12, 1), MAX_WIDTH);
        set_width(9);
        assert_eq!(width(), MAX_WIDTH);
        set_width(1);
    }

    #[test]
    fn a_paused_indexer_or_a_person_at_the_mac_holds_the_layout_models_background_work() {
        assert!(model_allowed(0, None, true), "lending allows it");
        assert!(!model_allowed(0, None, false), "the person at the Mac holds it");
        assert!(!model_allowed(1, None, true), "paused holds it");
        assert!(model_allowed(0, Some("always"), false));
        assert!(!model_allowed(1, Some("always"), false));
        assert!(!model_allowed(0, Some("off"), true));
        let before = PAUSED.load(Ordering::SeqCst);
        paused_changed(true);
        assert!(!background_model_allowed(), "paused holds it");
        paused_changed(false);
        assert_eq!(PAUSED.load(Ordering::SeqCst), before);
    }
}
