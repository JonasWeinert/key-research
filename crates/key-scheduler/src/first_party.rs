//! First-party plugins, registered from their manifests (`plugins/first-party`): id, name,
//! layer, the actions they own (calling one activates them) and their scheduler request.
use crate::{Layer, Registration, SchedulerRequest};

include!(concat!(env!("OUT_DIR"), "/manifests.rs"));

/// Every first-party plugin but the kernel and shell (always on, not scheduled).
pub fn registrations() -> Vec<Registration> {
    MANIFESTS.iter().filter_map(|text| parse(text)).collect()
}

fn parse(text: &str) -> Option<Registration> {
    let manifest: serde_json::Value = serde_json::from_str(text).ok()?;
    let layer: Layer = serde_json::from_value(manifest.get("layer")?.clone()).ok()?;
    if matches!(layer, Layer::Kernel | Layer::Shell) {
        return None;
    }
    let mut registration = Registration::new(manifest["id"].as_str()?, manifest["name"].as_str()?, layer);
    if let Some(request) = manifest.get("scheduler").and_then(|r| serde_json::from_value::<SchedulerRequest>(r.clone()).ok()) {
        registration.request = request;
    }
    registration.actions = manifest["owns"]["actions"].as_array().map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect()).unwrap_or_default();
    registration.sandboxed = false;
    Some(registration)
}

#[cfg(test)]
mod tests {
    #[test]
    fn registers_every_first_party_plugin_but_kernel_and_shell() {
        let all = super::registrations();
        assert_eq!(all.len(), super::MANIFESTS.len() - 2);
        let feeds = all.iter().find(|r| r.plugin == "org.key.feeds").unwrap();
        assert_eq!((feeds.name.as_str(), feeds.request.share), ("Feeds", 10));
        let pdf = all.iter().find(|r| r.plugin == "org.key.pdf").unwrap();
        assert_eq!(pdf.request.share, 100, "first-party core plugins have share 100");
        assert!(all.iter().all(|r| !r.sandboxed));
    }
}
