//! The address of a scholarly article's PDF, built from the address of its page where the
//! publisher's own addresses make that possible (`direct_pdf`). Find PDF's open-access chain
//! (the desktop host's `web_find_pdf`) tries it before the page, and institutional access
//! (org.key.access, through the host's `metadata.scholarAccess` seam) offers it with its routes.
//!
//! The crate asks nobody and never touches the disk. The routing through the reader's
//! institution (library proxies, publishers' sign-in addresses, institution search, the pause
//! between fetches) is org.key.access's (`plugins/org.key.access/crates/key-access`).
pub mod pdf;
pub mod urls;

pub use pdf::direct_pdf;
