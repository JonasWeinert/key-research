//! Network bytes for the scheduler's ledger.
//!
//! Every hop a [`SafeHttpClient`](crate::SafeHttpClient) sends counts its bytes: the request
//! line, headers and body out, and the response headers and body in (after decoding). They are
//! booked to the thread's account ([`with_account`], a plugin id the host sets around each
//! command), else to the client's purpose (`SafeHttpClient::shared`'s name, for work on threads
//! of its own), else to `unattributed`. The host takes the totals every few seconds
//! ([`take_bytes`]) and reports them to the ledger.
use std::cell::RefCell;
use std::collections::BTreeMap;
use std::sync::Mutex;

/// The account of bytes no account or purpose claimed.
pub const UNATTRIBUTED: &str = "unattributed";

thread_local! {
    static ACCOUNT: RefCell<Option<String>> = const { RefCell::new(None) };
}

static BYTES: Mutex<BTreeMap<String, u64>> = Mutex::new(BTreeMap::new());

/// Runs `f` with this thread's requests booked to `account`, then restores the previous one.
pub fn with_account<T>(account: &str, f: impl FnOnce() -> T) -> T {
    let previous = ACCOUNT.with(|a| a.replace(Some(account.to_string())));
    struct Restore(Option<String>);
    impl Drop for Restore {
        fn drop(&mut self) {
            let previous = self.0.take();
            ACCOUNT.with(|a| *a.borrow_mut() = previous);
        }
    }
    let _restore = Restore(previous);
    f()
}

/// This thread's account, if one was set.
#[must_use]
pub fn current_account() -> Option<String> {
    ACCOUNT.with(|a| a.borrow().clone())
}

/// Books `bytes` to this thread's account, else `purpose`, else [`UNATTRIBUTED`].
pub fn book(purpose: Option<&str>, bytes: u64) {
    if bytes == 0 {
        return;
    }
    let key = current_account().or_else(|| purpose.filter(|p| !p.is_empty()).map(String::from)).unwrap_or_else(|| UNATTRIBUTED.into());
    let mut totals = BYTES.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    *totals.entry(key).or_default() += bytes;
}

/// The bytes booked since the last call, by account or purpose.
#[must_use]
pub fn take_bytes() -> Vec<(String, u64)> {
    let mut totals = BYTES.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    std::mem::take(&mut *totals).into_iter().collect()
}
