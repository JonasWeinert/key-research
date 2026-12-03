//! Plugins' settings (plugins.md §2.8, K2): the values a plugin's `contributes.settings` pages
//! declare, kept by the kernel for every plugin in one app-wide store,
//! `<data-dir>/plugin-settings.json` (mode 0600). They replace main's old
//! `userData/plugin-settings.json`, which main imports once (`plugins.settings.import`).
//!
//! - **Identity:** the plugin is never a parameter of its own call: main stamps the caller (the
//!   plugin's port), or the person sets them in Settings.
//! - **Validation:** only names the plugin's pages declare, each of its declared type (`boolean`,
//!   `number`, `integer`, `string`), within its `enum`, `minimum`/`maximum` and `maxLength`;
//!   `null` resets a value to its default.
//! - **Quota:** at most [`MAX_BYTES`] of JSON per plugin; a write past it is refused.
//! - **Integrity:** the file carries the SHA-256 of its values; a file that does not match (or
//!   does not parse) is moved aside (`.unreadable`) and every plugin starts from its defaults.
use key_plugin_api::Manifest;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::path::PathBuf;

/// The most JSON one plugin's settings may take.
pub const MAX_BYTES: usize = 64 * 1024;
/// The longest string value, unless the schema's `maxLength` says less.
pub const MAX_STRING: usize = 4000;

type Values = BTreeMap<String, Map<String, Value>>;

#[derive(Serialize, Deserialize)]
struct FileShape {
    version: u32,
    plugins: Values,
    sha256: String,
}

fn digest(values: &Values) -> String {
    let bytes = serde_json::to_vec(values).unwrap_or_default();
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

/// What an import left: imported plugin ids, and the ids it could not take (unknown plugins
/// keep their values in main's old file until they are installed).
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Imported {
    pub imported: Vec<String>,
    pub pending: Vec<String>,
    /// Names dropped because the plugin no longer declares them or their value does not fit.
    pub dropped: Vec<String>,
}

#[derive(Default)]
pub struct SettingsStore {
    path: Option<PathBuf>,
    values: Values,
    /// Why the file on disk was set aside, if it was.
    pub recovered: Option<String>,
}

/// The declared properties of every settings page a manifest contributes.
fn declared(manifest: &Manifest) -> Map<String, Value> {
    let mut out = Map::new();
    for page in &manifest.contributes.settings {
        if let Some(props) = page.schema.get("properties").and_then(Value::as_object) {
            for (name, schema) in props {
                out.insert(name.clone(), schema.clone());
            }
        }
    }
    out
}

/// Why `value` does not fit the property's schema, if it does not.
fn misfit(name: &str, schema: &Value, value: &Value) -> Option<String> {
    let kind = schema.get("type").and_then(Value::as_str).unwrap_or("string");
    let ok = match kind {
        "boolean" => value.is_boolean(),
        "number" => value.is_number(),
        "integer" => value.is_i64() || value.is_u64(),
        "string" => value.is_string(),
        _ => false,
    };
    if !ok {
        return Some(format!("{name} must be a {kind}"));
    }
    if let Some(options) = schema.get("enum").and_then(Value::as_array)
        && !options.contains(value)
    {
        return Some(format!("{name} must be one of its choices"));
    }
    if let Some(n) = value.as_f64() {
        if schema.get("minimum").and_then(Value::as_f64).is_some_and(|min| n < min) {
            return Some(format!("{name} is below its minimum"));
        }
        if schema.get("maximum").and_then(Value::as_f64).is_some_and(|max| n > max) {
            return Some(format!("{name} is above its maximum"));
        }
    }
    if let Some(s) = value.as_str() {
        let max = schema.get("maxLength").and_then(Value::as_u64).map_or(MAX_STRING, |m| (m as usize).min(MAX_STRING));
        if s.chars().count() > max {
            return Some(format!("{name} is longer than {max} characters"));
        }
    }
    None
}

impl SettingsStore {
    pub fn memory() -> Self {
        SettingsStore::default()
    }

    /// The store at `path`; a file that fails its checksum is set aside.
    pub fn open(path: PathBuf) -> Self {
        let mut store = SettingsStore { path: Some(path.clone()), ..Self::default() };
        match std::fs::read_to_string(&path) {
            Ok(text) => match serde_json::from_str::<FileShape>(&text) {
                Ok(f) if f.version == 1 && digest(&f.plugins) == f.sha256 => store.values = f.plugins,
                Ok(_) => store.set_aside("The plugin settings file does not match its checksum"),
                Err(e) => store.set_aside(&format!("The plugin settings file does not parse: {e}")),
            },
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => store.recovered = Some(e.to_string()),
        }
        store
    }

    fn set_aside(&mut self, why: &str) {
        if let Some(path) = &self.path {
            let _ = std::fs::rename(path, path.with_extension("json.unreadable"));
        }
        self.recovered = Some(why.to_string());
    }

    fn save(&self) -> Result<(), String> {
        let Some(path) = &self.path else { return Ok(()) };
        let shape = FileShape { version: 1, sha256: digest(&self.values), plugins: self.values.clone() };
        let text = serde_json::to_vec_pretty(&shape).map_err(|e| e.to_string())?;
        crate::secrets::write_private(path, &text).map_err(|_| "Could not save the plugin settings".to_string())
    }

    /// A plugin's stored values (names it still declares only; defaults are its pages').
    pub fn get(&self, manifest: &Manifest) -> Map<String, Value> {
        let names = declared(manifest);
        self.values.get(&manifest.id).map(|v| v.iter().filter(|(k, _)| names.contains_key(*k)).map(|(k, v)| (k.clone(), v.clone())).collect()).unwrap_or_default()
    }

    /// Sets some of a plugin's values (`null` resets one). Every name and value is checked
    /// before anything changes; the result is the plugin's values after the write.
    pub fn set(&mut self, manifest: &Manifest, values: &Value) -> Result<Map<String, Value>, String> {
        let Value::Object(changes) = values else { return Err("invalid_params: settings are an object of values".into()) };
        let names = declared(manifest);
        let mut next = self.get(manifest);
        for (name, value) in changes {
            let Some(schema) = names.get(name) else {
                return Err(format!("invalid_params: {name} is not one of {}'s settings", manifest.name));
            };
            if value.is_null() {
                next.remove(name);
                continue;
            }
            if let Some(why) = misfit(name, schema, value) {
                return Err(format!("invalid_params: {why}"));
            }
            next.insert(name.clone(), value.clone());
        }
        let size = serde_json::to_vec(&next).map(|b| b.len()).unwrap_or(usize::MAX);
        if size > MAX_BYTES {
            return Err(format!("quota_exceeded: {}'s settings would take {size} bytes; the limit is {MAX_BYTES}", manifest.name));
        }
        let before = self.values.insert(manifest.id.clone(), next.clone());
        if let Err(e) = self.save() {
            match before {
                Some(v) => self.values.insert(manifest.id.clone(), v),
                None => self.values.remove(&manifest.id),
            };
            return Err(e);
        }
        Ok(next)
    }

    /// Takes main's old file (`{pluginId: {name: value}}`) for the plugins the kernel knows;
    /// values the kernel already holds win. Names a plugin no longer declares, and values that
    /// do not fit, are reported in `dropped`.
    pub fn import(&mut self, old: &Value, manifest: &dyn Fn(&str) -> Option<Manifest>) -> Result<Imported, String> {
        let Value::Object(all) = old else { return Err("invalid_params: the old settings are an object".into()) };
        let mut out = Imported::default();
        for (id, values) in all {
            let Some(m) = manifest(id) else {
                out.pending.push(id.clone());
                continue;
            };
            let names = declared(&m);
            let mut merged = self.get(&m);
            for (name, value) in values.as_object().into_iter().flatten() {
                let fits = names.get(name).is_some_and(|schema| value.is_null() || misfit(name, schema, value).is_none());
                if !fits {
                    out.dropped.push(format!("{id}.{name}"));
                } else if !value.is_null() {
                    merged.entry(name.clone()).or_insert_with(|| value.clone());
                }
            }
            if serde_json::to_vec(&merged).map(|b| b.len()).unwrap_or(usize::MAX) > MAX_BYTES {
                out.dropped.push(id.clone());
                continue;
            }
            self.values.insert(id.clone(), merged);
            out.imported.push(id.clone());
        }
        self.save()?;
        Ok(out)
    }

    /// Forgets a plugin's settings (uninstall).
    pub fn forget(&mut self, plugin: &str) -> Result<(), String> {
        if self.values.remove(plugin).is_some() {
            self.save()?;
        }
        Ok(())
    }
}
