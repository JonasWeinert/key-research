//! A caption cue, as a media source keeps it: the shared shape the library stores (the
//! source's media state and its `caption` search chunks). Reading caption formats is the
//! Media plugin's (`plugins/org.key.media/crates/key-media/src/captions.rs`).
use crate::Result;
use serde::{Deserialize, Serialize};
pub const MAX_CAPTION_BYTES: usize = 4 * 1024 * 1024;
pub const MAX_CUES: usize = 50_000;
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Cue {
    pub start: f64,
    pub end: f64,
    pub text: String,
}
impl Cue {
    pub fn validate(&self) -> Result<()> {
        if !self.start.is_finite()
            || !self.end.is_finite()
            || self.start < 0.0
            || self.end <= self.start
            || self.text.trim().is_empty()
            || self.text.len() > 64 * 1024
        {
            return Err(
                "Caption needs finite increasing times and nonempty text under 64 KiB".into(),
            );
        }
        Ok(())
    }
}

