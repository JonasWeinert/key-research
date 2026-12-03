//! Who goes first on the network.
//!
//! Every request runs at a [`Priority`]: what the person just clicked or typed
//! (`Interactive`), what an open view needs soon (`High`), ordinary work
//! (`Normal`) and bulk work nobody waits on (`Background`). A thread carries its
//! priority ([`with_priority`]), so code that sends requests deep inside a
//! library does not need it passed down; a thread that never said runs at
//! `Normal`.
//!
//! The priority decides the order in which waiters pass a host's
//! [`RequestGate`](crate::RequestGate), and interactive requests in flight are
//! counted ([`interactive_in_flight`]) so long background transfers can pause
//! between chunks while the person waits on the network.
//!
//! A thread may also carry a deadline ([`with_deadline`]): the latest moment a
//! request on it may still start. Gate waits never outlast it. A time limit
//! ([`with_time_limit`]) is stricter: the moment by which a request on the thread must have
//! finished, so each hop's resolve, connect and request timeouts shrink to what is left.
use std::cell::Cell;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Instant;

/// The network priority of a request.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Priority {
    /// The person clicked or typed and waits for this answer.
    Interactive = 0,
    /// An open view needs it soon.
    High = 1,
    /// Ordinary work.
    #[default]
    Normal = 2,
    /// Bulk work nobody waits on.
    Background = 3,
}

impl Priority {
    /// All priorities, best first.
    pub const ALL: [Priority; 4] = [Priority::Interactive, Priority::High, Priority::Normal, Priority::Background];

    pub(crate) const fn rank(self) -> usize {
        self as usize
    }
}

thread_local! {
    static PRIORITY: Cell<Option<Priority>> = const { Cell::new(None) };
    static DEADLINE: Cell<Option<Instant>> = const { Cell::new(None) };
    static LIMIT: Cell<Option<Instant>> = const { Cell::new(None) };
}

/// This thread's priority; `Normal` when it never said.
#[must_use]
pub fn current_priority() -> Priority {
    PRIORITY.with(Cell::get).unwrap_or_default()
}

/// This thread's priority, if one was set.
#[must_use]
pub fn explicit_priority() -> Option<Priority> {
    PRIORITY.with(Cell::get)
}

/// Runs `f` with this thread's requests at `priority`, then restores the previous one.
pub fn with_priority<T>(priority: Priority, f: impl FnOnce() -> T) -> T {
    let previous = PRIORITY.with(|p| p.replace(Some(priority)));
    let _restore = Restore(move || PRIORITY.with(|p| p.set(previous)));
    f()
}

/// This thread's deadline for starting requests, if one was set.
#[must_use]
pub fn current_deadline() -> Option<Instant> {
    DEADLINE.with(Cell::get)
}

/// Runs `f` with a deadline for starting this thread's requests (the earlier of `deadline`
/// and any deadline already set), then restores the previous one.
pub fn with_deadline<T>(deadline: Instant, f: impl FnOnce() -> T) -> T {
    let previous = DEADLINE.with(Cell::get);
    let effective = previous.map_or(deadline, |p| p.min(deadline));
    DEADLINE.with(|d| d.set(Some(effective)));
    let _restore = Restore(move || DEADLINE.with(|d| d.set(previous)));
    f()
}

/// The moment by which this thread's requests must have finished, if one was set.
#[must_use]
pub fn current_time_limit() -> Option<Instant> {
    LIMIT.with(Cell::get)
}

/// Runs `f` with its requests bounded to finish by `limit` (the earlier of `limit` and any
/// limit already set; a request start deadline is set too), then restores the previous ones.
pub fn with_time_limit<T>(limit: Instant, f: impl FnOnce() -> T) -> T {
    let previous = LIMIT.with(Cell::get);
    let effective = previous.map_or(limit, |p| p.min(limit));
    LIMIT.with(|l| l.set(Some(effective)));
    let _restore = Restore(move || LIMIT.with(|l| l.set(previous)));
    with_deadline(effective, f)
}

struct Restore<F: FnMut()>(F);
impl<F: FnMut()> Drop for Restore<F> {
    fn drop(&mut self) {
        (self.0)();
    }
}

static INTERACTIVE: AtomicUsize = AtomicUsize::new(0);

/// How many interactive requests are being sent or waited for right now, in this process.
#[must_use]
pub fn interactive_in_flight() -> usize {
    INTERACTIVE.load(Ordering::Acquire)
}

/// Counts one interactive request until dropped. The safe client counts its own; a caller that
/// makes the person wait on the network another way (a loopback mock, a non-HTTP transport)
/// can count it too.
#[must_use]
pub struct InteractiveFlight(bool);

impl InteractiveFlight {
    /// Counts the request when `priority` is interactive (else does nothing).
    pub fn begin(priority: Priority) -> Self {
        let counted = priority == Priority::Interactive;
        if counted {
            INTERACTIVE.fetch_add(1, Ordering::AcqRel);
        }
        Self(counted)
    }
}

impl Drop for InteractiveFlight {
    fn drop(&mut self) {
        if self.0 {
            INTERACTIVE.fetch_sub(1, Ordering::AcqRel);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn priority_and_deadline_are_scoped_to_the_thread_and_restored() {
        assert_eq!(current_priority(), Priority::Normal);
        assert_eq!(explicit_priority(), None);
        with_priority(Priority::Background, || {
            assert_eq!(current_priority(), Priority::Background);
            with_priority(Priority::Interactive, || assert_eq!(current_priority(), Priority::Interactive));
            assert_eq!(current_priority(), Priority::Background);
            std::thread::spawn(|| assert_eq!(current_priority(), Priority::Normal)).join().unwrap();
        });
        assert_eq!(explicit_priority(), None);

        let soon = Instant::now() + Duration::from_secs(1);
        let later = soon + Duration::from_secs(5);
        with_deadline(soon, || {
            // A nested, later deadline never extends the outer one.
            with_deadline(later, || assert_eq!(current_deadline(), Some(soon)));
            assert_eq!(current_deadline(), Some(soon));
        });
        assert_eq!(current_deadline(), None);

        with_time_limit(later, || {
            assert_eq!(current_deadline(), Some(later), "a limit is also a start deadline");
            with_time_limit(soon, || assert_eq!(current_time_limit(), Some(soon)));
            with_time_limit(later + Duration::from_secs(1), || assert_eq!(current_time_limit(), Some(later)));
        });
        assert_eq!((current_time_limit(), current_deadline()), (None, None));
    }

    #[test]
    fn interactive_requests_are_counted_while_in_flight() {
        let _background = InteractiveFlight::begin(Priority::Background);
        let flight = InteractiveFlight::begin(Priority::Interactive);
        // Other tests may count their own at the same time; this one is counted.
        assert!(interactive_in_flight() >= 1);
        assert!(flight.0 && !_background.0);
    }
}
