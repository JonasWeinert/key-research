//! The pause between two fetches from the same publisher, in seconds.
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub const DEFAULT_PACE: (f64, f64) = (2.0, 3.0);
/// Platforms that get a longer pause than the default.
pub const PUBLISHER_PACE: &[(&str, (f64, f64))] = &[("elsevier", (5.0, 7.0))];
pub const MIN_SECONDS: f64 = 0.5;
pub const MAX_SECONDS: f64 = 120.0;

/// What Settings says: a default pair and pairs per platform id, each `[min, max]`.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
pub struct PaceOverrides {
    #[serde(default)]
    pub default: Option<(f64, f64)>,
    #[serde(default)]
    pub publishers: BTreeMap<String, (f64, f64)>,
}

/// The built-in pause for a platform.
pub fn default_pace(platform_id: Option<&str>) -> (f64, f64) {
    platform_id.and_then(|id| PUBLISHER_PACE.iter().find(|(p, _)| *p == id)).map(|(_, pair)| *pair).unwrap_or(DEFAULT_PACE)
}

/// A pair made valid: min at least half a second, max at least min, both at most two
/// minutes. A pair that is not two finite numbers is no pair.
pub fn valid(pair: (f64, f64)) -> Option<(f64, f64)> {
    if !pair.0.is_finite() || !pair.1.is_finite() {
        return None;
    }
    let min = pair.0.clamp(MIN_SECONDS, MAX_SECONDS);
    Some((min, pair.1.clamp(min, MAX_SECONDS)))
}

/// `(min_seconds, max_seconds)`. The most specific wins: the settings' pair for this
/// platform, the built-in pair for this platform, the settings' default, the built-in default.
pub fn pace(platform_id: Option<&str>, overrides: &PaceOverrides) -> (f64, f64) {
    let built_in = platform_id.and_then(|id| PUBLISHER_PACE.iter().find(|(p, _)| *p == id)).map(|(_, pair)| *pair);
    platform_id
        .and_then(|id| overrides.publishers.get(id))
        .and_then(|pair| valid(*pair))
        .or(built_in)
        .or_else(|| overrides.default.and_then(valid))
        .unwrap_or(DEFAULT_PACE)
}
