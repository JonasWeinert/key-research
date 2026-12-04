//! `os.services.provide`: plugins' entries in macOS's Services menu (plugins.md §2.11).
//!
//! A plugin declares `contributes.systemServices` (and the `os [systemServices]` permission).
//! When Key is packaged, [`info_plist`] turns the declared entries into Key's `NSServices`
//! (`key-kernel-host --services-plist`, run by electron-builder's `afterPack`). Electron gives
//! main no `NSApp.servicesProvider`, so the kernel serves the port itself: a long-lived helper
//! (this binary with `--os-helper services`, [`mac::helper_main`]) registers a provider on
//! [`PORT`] with `NSRegisterServicesProvider` and runs an AppKit loop. Each request the person
//! makes from another app's Services menu comes back to the kernel ([`Services::requested`]),
//! which checks that the plugin is on, granted and declared it, audits it and asks main to run
//! the plugin's own action (`os.services.requested`); main answers with `os.services.reply`,
//! which goes back to the helper and, for entries that return text, into the other app.
use crate::{Kernel, KernelEvent};
use key_plugin_api::{Manifest, OsService, Permission};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::io::Write;

/// The port Key's `NSServices` entries name and the helper registers.
pub const PORT: &str = "KeyServices";
/// The provider's method (`keyService:userData:error:`).
pub const MESSAGE: &str = "keyService";
/// Plain text, as the Services menu sends and returns it.
pub const TEXT_TYPES: [&str; 2] = ["public.utf8-plain-text", "NSStringPboardType"];

fn granted(m: &Manifest) -> bool {
    m.permissions.iter().any(|r| matches!(&r.permission, Permission::Os { services } if services.contains(&OsService::SystemServices)))
}

/// Key's `NSServices` for these manifests: one entry per declared, granted service.
pub fn info_plist<'a>(manifests: impl IntoIterator<Item = &'a Manifest>) -> Value {
    let mut out = Vec::new();
    for m in manifests {
        if !granted(m) {
            continue;
        }
        for s in &m.contributes.system_services {
            let mut entry = json!({
                "NSMenuItem": {"default": s.title},
                "NSMessage": MESSAGE,
                "NSPortName": PORT,
                "NSSendTypes": TEXT_TYPES,
                "NSUserData": format!("{}/{}", m.id, s.id),
                "NSRequiredContext": {},
            });
            if s.returns_text {
                entry["NSReturnTypes"] = json!(TEXT_TYPES);
            }
            out.push(entry);
        }
    }
    Value::Array(out)
}

/// A request waiting for main's answer.
struct Pending {
    helper_id: u64,
    caller: String,
    action: String,
}

/// The Services provider's state in the kernel: requests in flight and the helper's stdin.
#[derive(Default)]
pub struct Services {
    pending: BTreeMap<u64, Pending>,
    next: u64,
    helper: Option<Box<dyn Write + Send>>,
}

impl Services {
    /// Where answers for the helper go (its stdin; a buffer in tests).
    pub fn connect(&mut self, helper: Box<dyn Write + Send>) {
        self.helper = Some(helper);
    }

    pub fn connected(&self) -> bool {
        self.helper.is_some()
    }

    fn answer(&mut self, helper_id: u64, result: Result<Option<String>, String>) {
        let line = match result {
            Ok(text) => json!({"id": helper_id, "text": text}),
            Err(error) => json!({"id": helper_id, "error": error}),
        };
        if let Some(out) = self.helper.as_mut() {
            let ok = writeln!(out, "{line}").and_then(|_| out.flush()).is_ok();
            if !ok {
                self.helper = None;
            }
        }
    }

    /// The person chose an entry (`NSUserData` `<plugin>/<service>`) on `text`. Allowed: an
    /// `os.services.requested` event for main. Refused: answered at once, and audited.
    pub fn requested(&mut self, kernel: &mut Kernel, helper_id: u64, user_data: &str, text: String) {
        let found = (|| {
            let (plugin, service) = user_data.split_once('/').ok_or("Unknown service")?;
            let m = kernel.registry.manifest(plugin).ok_or("That plugin is not installed")?;
            let s = m.contributes.system_services.iter().find(|s| s.id == service).ok_or("That plugin no longer offers this service")?;
            if !kernel.registry.is_on(plugin) {
                return Err("That plugin is turned off in Key");
            }
            if !granted(m) {
                return Err("That plugin may not offer services");
            }
            if text.len() > 1_000_000 {
                return Err("The text is too long for a service");
            }
            Ok((plugin.to_string(), s.action.clone(), s.returns_text))
        })();
        match found {
            Ok((plugin, action, returns_text)) => {
                self.next += 1;
                let request = self.next;
                let caller = format!("plugin:{plugin}");
                kernel.audit.append("os", &caller, "os.services.provide", None, "requested", Some(action.clone()));
                kernel.events.push(KernelEvent { name: "os.services.requested".into(), payload: json!({"request": request, "pluginId": plugin, "action": action, "text": text, "returnsText": returns_text}) });
                self.pending.insert(request, Pending { helper_id, caller, action });
            }
            Err(e) => {
                kernel.audit.append("os", "main", "os.services.provide", None, "refused", Some(user_data.chars().take(200).collect()));
                self.answer(helper_id, Err(e.to_string()));
            }
        }
    }

    /// Main ran the action (`os.services.reply {request, text?, error?}`).
    pub fn reply(&mut self, kernel: &mut Kernel, request: u64, text: Option<String>, error: Option<String>) -> Result<(), String> {
        let p = self.pending.remove(&request).ok_or_else(|| format!("No service request {request}"))?;
        let outcome = if error.is_some() { "error" } else { "ok" };
        kernel.audit.append("os", &p.caller, "os.services.provide", None, outcome, Some(p.action));
        self.answer(p.helper_id, match error {
            Some(e) => Err(e),
            None => Ok(text.map(|t| t.chars().take(1_000_000).collect())),
        });
        Ok(())
    }

    pub fn in_flight(&self) -> usize {
        self.pending.len()
    }
}

/// Whether any plugin the kernel knows declares a service (the helper starts only then).
pub fn any_declared(kernel: &Kernel) -> bool {
    kernel.registry.order().iter().filter_map(|id| kernel.registry.manifest(id)).any(|m| granted(m) && !m.contributes.system_services.is_empty())
}

#[cfg(target_os = "macos")]
pub mod mac {
    //! The helper: a background AppKit process that serves Key's Services port.
    use super::PORT;
    use objc2::rc::Retained;
    use objc2::runtime::NSObject;
    use objc2::{define_class, msg_send};
    use objc2_app_kit::{NSApplication, NSApplicationActivationPolicy, NSPasteboard, NSPasteboardTypeString, NSRegisterServicesProvider, NSUpdateDynamicServices};
    use objc2_foundation::NSString;
    use serde_json::{Value, json};
    use std::collections::BTreeMap;
    use std::io::{BufRead, Write};
    use std::sync::{Condvar, Mutex, OnceLock};
    use std::time::{Duration, Instant};

    /// Answers from the kernel by request id.
    static ANSWERS: OnceLock<(Mutex<BTreeMap<u64, Value>>, Condvar)> = OnceLock::new();
    static NEXT: Mutex<u64> = Mutex::new(0);

    fn answers() -> &'static (Mutex<BTreeMap<u64, Value>>, Condvar) {
        ANSWERS.get_or_init(|| (Mutex::new(BTreeMap::new()), Condvar::new()))
    }

    /// One request to the kernel, waiting at most `wait` for its answer.
    fn ask(user_data: &str, text: &str, wait: Duration) -> Result<Option<String>, String> {
        let id = {
            let mut n = NEXT.lock().unwrap_or_else(|e| e.into_inner());
            *n += 1;
            *n
        };
        let line = json!({"id": id, "userData": user_data, "text": text});
        {
            let mut out = std::io::stdout().lock();
            writeln!(out, "{line}").and_then(|_| out.flush()).map_err(|e| e.to_string())?;
        }
        let (lock, ready) = answers();
        let deadline = Instant::now() + wait;
        let mut map = lock.lock().unwrap_or_else(|e| e.into_inner());
        loop {
            if let Some(answer) = map.remove(&id) {
                if let Some(e) = answer.get("error").and_then(Value::as_str) {
                    return Err(e.to_string());
                }
                return Ok(answer.get("text").and_then(Value::as_str).map(str::to_string));
            }
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return Err("Key did not answer in time".into());
            }
            map = ready.wait_timeout(map, left).unwrap_or_else(|e| e.into_inner()).0;
        }
    }

    define_class!(
        // SAFETY: NSObject has no subclassing requirements; the class has no ivars.
        #[unsafe(super(NSObject))]
        #[name = "KeyServicesProvider"]
        struct Provider;

        impl Provider {
            /// `keyService:userData:error:`, as the Services menu calls it.
            #[unsafe(method(keyService:userData:error:))]
            fn key_service(&self, pboard: &NSPasteboard, user_data: &NSString, error: *mut *mut NSString) {
                // SAFETY: a static NSString constant.
                let kind = unsafe { NSPasteboardTypeString };
                let text = pboard.stringForType(kind).map(|s| s.to_string()).unwrap_or_default();
                match ask(&user_data.to_string(), &text, Duration::from_secs(25)) {
                    Ok(Some(answer)) => {
                        pboard.clearContents();
                        pboard.setString_forType(&NSString::from_str(&answer), kind);
                    }
                    Ok(None) => {}
                    Err(message) => {
                        if !error.is_null() {
                            // SAFETY: AppKit passes a valid out-pointer; the string is
                            // autoreleased for the caller as the convention asks.
                            unsafe { *error = Retained::autorelease_return(NSString::from_str(&message)) };
                        }
                    }
                }
            }
        }
    );

    /// The helper's body: reads the kernel's answers on stdin, serves the port until stdin
    /// closes (the kernel quit).
    pub fn helper_main() -> i32 {
        let Some(mtm) = objc2::MainThreadMarker::new() else { return 2 };
        std::thread::spawn(|| {
            for line in std::io::stdin().lock().lines() {
                let Ok(line) = line else { break };
                let Ok(answer) = serde_json::from_str::<Value>(&line) else { continue };
                let Some(id) = answer.get("id").and_then(Value::as_u64) else { continue };
                let (lock, ready) = answers();
                lock.lock().unwrap_or_else(|e| e.into_inner()).insert(id, answer);
                ready.notify_all();
            }
            std::process::exit(0);
        });
        let app = NSApplication::sharedApplication(mtm);
        app.setActivationPolicy(NSApplicationActivationPolicy::Prohibited);
        // SAFETY: a plain NSObject subclass with no ivars.
        let provider: Retained<Provider> = unsafe { msg_send![<Provider as objc2::ClassType>::class(), new] };
        // SAFETY: the provider implements the method Key's NSServices entries name.
        unsafe { NSRegisterServicesProvider(Some(&provider), &NSString::from_str(PORT)) };
        NSUpdateDynamicServices();
        app.run();
        0
    }
}
