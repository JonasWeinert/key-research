//! Static manifest checks the kernel runs at install and the packer runs at build. They are
//! the cheap half of the trust boundary: what a manifest does not declare, the kernel never
//! routes to the plugin. The other half is the per-call grant check in each runtime.
use crate::{
    Layer, MANIFEST_VERSION, Manifest, Permission, Runtime, UiSource, When,
    data::valid_json_path,
    hook::EVENTS,
    hook_definition, is_sealed, seam_definition,
    ui::THEME_SLOTS,
};
use semver::{Version, VersionReq};
use std::collections::BTreeSet;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Issue {
    pub path: String,
    pub message: String,
}

struct Check<'a> {
    m: &'a Manifest,
    issues: Vec<Issue>,
}

impl Check<'_> {
    fn fail(&mut self, path: impl Into<String>, message: impl Into<String>) {
        self.issues.push(Issue {
            path: path.into(),
            message: message.into(),
        });
    }
    fn first_party(&self) -> bool {
        self.m.publisher.id == "org.key"
    }
    fn permitted(&self, test: impl Fn(&Permission) -> bool) -> bool {
        self.m.permissions.iter().any(|p| test(&p.permission))
    }
    fn when(&mut self, path: String, when: &Option<When>) {
        if let Some(Err(e)) = when.as_ref().map(When::parse) {
            self.fail(path, e);
        }
    }
    fn req(&mut self, path: String, req: &str) {
        if VersionReq::parse(req).is_err() {
            self.fail(path, format!("not a semver requirement: {req}"));
        }
    }
    fn package_path(&mut self, path: String, value: &str) {
        if value.is_empty()
            || value.starts_with('/')
            || value.contains('\\')
            || value.split('/').any(|p| p == "..")
        {
            self.fail(path, format!("not a package-relative path: {value}"));
        }
    }
    /// A font family name: letters, digits, spaces and hyphens, at most 64 bytes.
    fn font_family(&mut self, path: &str, family: &str) {
        let ok = !family.trim().is_empty() && family.len() <= 64 && family.chars().all(|ch| ch.is_alphanumeric() || ch == ' ' || ch == '-');
        if !ok {
            self.fail(path, "a family name is letters, digits, spaces and hyphens");
        }
    }
    /// A font file of the package: never a URL, a font type, a weight in steps of 100.
    fn font_file(&mut self, path: String, file: &crate::FontFile) {
        let lower = file.path.to_ascii_lowercase();
        if lower.contains(':') {
            self.fail(&path, "fonts come from the package or the system, never a URL");
        } else {
            self.package_path(path.clone(), &file.path);
        }
        if ![".woff2", ".otf", ".ttf"].iter().any(|ext| lower.ends_with(ext)) {
            self.fail(&path, "use a .woff2, .otf or .ttf file");
        }
        if !(100..=900).contains(&file.weight) || file.weight % 100 != 0 {
            self.fail(&path, "weight is 100..=900 in steps of 100");
        }
    }
    /// A shell command a first-party plugin owns (`owns.commands`, exact or `prefix.*`).
    fn own_command(&self, name: &str) -> bool {
        self.first_party()
            && self.m.owns.as_ref().is_some_and(|o| {
                o.commands.iter().any(|pat| match pat.strip_suffix(".*") {
                    Some(prefix) => name.starts_with(prefix) && name[prefix.len()..].starts_with('.'),
                    None => pat == name,
                })
            })
    }
    /// A key chord: modifiers (`cmd`, `ctrl`, `alt`/`option`, `shift`, `mod`) each once, joined
    /// with `+`, then one key (a character, a named key such as `enter` or `f5`).
    fn chord(&mut self, path: String, chord: &str) {
        const MODIFIERS: &[&str] = &["cmd", "command", "meta", "ctrl", "control", "alt", "option", "shift", "mod", "cmdorctrl"];
        let parts: Vec<String> = chord.trim().split('+').map(|p| p.trim().to_lowercase()).collect();
        let (key, mods) = parts.split_last().map(|(k, m)| (k.clone(), m.to_vec())).unwrap_or_default();
        let mut seen = std::collections::BTreeSet::new();
        let bad_mod = mods.iter().any(|m| !MODIFIERS.contains(&m.as_str()) || !seen.insert(m.clone()));
        if key.is_empty() || MODIFIERS.contains(&key.as_str()) || bad_mod {
            self.fail(path, format!("not a key chord: {chord}"));
        }
    }
    /// One of the plugin's own actions: contributed, or (first party) one it owns in Key's
    /// catalogue (`owns.actions`, exact or `prefix.*`).
    fn own_action(&self, name: &str) -> bool {
        self.m.contributes.actions.iter().any(|a| a.name == name)
            || (self.first_party()
                && self.m.owns.as_ref().is_some_and(|o| {
                    o.actions.iter().any(|pat| match pat.strip_suffix(".*") {
                        Some(prefix) => {
                            name.starts_with(prefix) && name[prefix.len()..].starts_with('.')
                        }
                        None => pat == name,
                    })
                }))
    }
    /// An action the plugin may run: its own, or one an `actions` grant pattern covers.
    fn callable(&mut self, path: String, name: &str) {
        let granted = self.permitted(|p| match p {
            Permission::Actions { patterns } => {
                patterns.iter().any(|pat| match pat.strip_suffix(".*") {
                    Some(prefix) => {
                        name.starts_with(prefix) && name[prefix.len()..].starts_with('.')
                    }
                    None => pat == name,
                })
            }
            _ => false,
        });
        if !self.own_action(name) && !granted {
            self.fail(
                path,
                format!("{name} is neither declared nor granted by an actions permission"),
            );
        }
    }
    fn ui(&mut self, path: String, ui: &UiSource) {
        match ui {
            UiSource::Native { .. } if !self.first_party() => {
                self.fail(path, "native UI is first-party only")
            }
            UiSource::Webview { entry } => self.package_path(path, entry),
            _ => {}
        }
    }
}

impl Manifest {
    pub fn validate(&self) -> Result<(), Vec<Issue>> {
        let mut c = Check {
            m: self,
            issues: Vec::new(),
        };
        let m = self;
        if m.manifest_version != MANIFEST_VERSION {
            c.fail(
                "manifestVersion",
                format!("unsupported manifest version {}", m.manifest_version),
            );
        }
        let id_ok = m.id.split('.').count() >= 3
            && m.id.split('.').all(|p| {
                p.as_bytes().first().is_some_and(u8::is_ascii_lowercase)
                    && p.bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
            });
        if !id_ok {
            c.fail(
                "id",
                "use a lower-case reverse-DNS id with at least three parts",
            );
        }
        if !m.id.starts_with(&format!("{}.", m.publisher.id)) {
            c.fail("id", "the id must start with the publisher id");
        }
        if Version::parse(&m.version).is_err() {
            c.fail("version", "not semver");
        }
        c.req("keyApi".into(), &m.key_api);
        if matches!(m.layer, Layer::Kernel | Layer::Shell)
            && !matches!(m.id.as_str(), "org.key.kernel" | "org.key.shell")
        {
            c.fail(
                "layer",
                "only org.key.kernel and org.key.shell are the kernel and shell",
            );
        }
        if m.owns.is_some() && !c.first_party() {
            c.fail(
                "owns",
                "only first-party manifests describe what they own in Key's code",
            );
        }
        if matches!(
            m.layer,
            Layer::Core | Layer::App | Layer::Kernel | Layer::Shell
        ) != c.first_party()
        {
            c.fail(
                "layer",
                "core and app plugins are exactly the first-party (org.key) ones",
            );
        }
        match &m.runtime {
            Runtime::Rust { .. } if !c.first_party() => {
                c.fail("runtime", "compiled-in Rust is first-party only")
            }
            Runtime::Wasm { component, .. } => {
                c.package_path("runtime.component".into(), component)
            }
            Runtime::JsWorker { entry } => c.package_path("runtime.entry".into(), entry),
            _ => {}
        }
        for (dep, req) in &m.dependencies {
            c.req(format!("dependencies.{dep}"), req);
        }

        for (i, p) in m.provides.iter().enumerate() {
            let path = format!("provides[{i}]");
            if is_sealed(&p.seam) {
                c.fail(
                    &path,
                    format!("{} is sealed; only the kernel provides it", p.seam),
                );
            } else if seam_definition(&p.seam).is_none()
                && !p.seam.starts_with(&format!("{}.", m.id))
            {
                c.fail(&path, format!("unknown seam {}", p.seam));
            }
            if Version::parse(&p.version).is_err() {
                c.fail(&path, "seam version is not semver");
            }
            if !c.permitted(
                |g| matches!(g, Permission::Provide { seams } if seams.contains(&p.seam)),
            ) {
                c.fail(&path, format!("needs a provide permission for {}", p.seam));
            }
            c.when(format!("{path}.when"), &p.when);
            // M2: which of the provider's own actions answers each of the seam's actions.
            let callable = crate::SEAM_ACTIONS.iter().any(|(seam, _)| *seam == p.seam);
            if !p.actions.is_empty() && !callable {
                c.fail(format!("{path}.actions"), format!("{} has no actions to map", p.seam));
            }
            for (seam_action, own) in &p.actions {
                let at = format!("{path}.actions.{seam_action}");
                if !callable {
                    break;
                }
                if seam_action.contains('*') || crate::seam_of_action(seam_action) != Some(p.seam.as_str()) {
                    c.fail(&at, format!("{seam_action} is not one of {}'s actions", p.seam));
                }
                let declared = m.contributes.actions.iter().any(|a| &a.name == own)
                    || (c.first_party() && m.owns.as_ref().is_some_and(|o| o.actions.iter().any(|a| a == own)));
                if !own.starts_with(&format!("{}.", m.id)) && !c.first_party() {
                    c.fail(&at, format!("{own} is not under the plugin's own id {}", m.id));
                } else if !declared {
                    c.fail(&at, format!("{own} is not among the plugin's contributed actions"));
                }
            }
            if callable && p.actions.is_empty() && !c.first_party() {
                c.fail(format!("{path}.actions"), format!("name which of the plugin's actions answers each of {}'s actions", p.seam));
            }
        }
        for (i, u) in m.consumes.iter().enumerate() {
            c.req(format!("consumes[{i}].version"), &u.version);
        }
        // `localService`: loopback ports the person's own engine listens on, never the
        // privileged range, each named once.
        for (i, request) in m.permissions.iter().enumerate() {
            if let Permission::LocalService { ports } = &request.permission {
                let path = format!("permissions[{i}].permission.ports");
                if ports.is_empty() {
                    c.fail(&path, "name at least one port");
                }
                if ports.iter().any(|p| *p < 1024) {
                    c.fail(&path, "local service ports are 1024 to 65535");
                }
                if ports.iter().collect::<BTreeSet<_>>().len() != ports.len() {
                    c.fail(&path, "a port is listed twice");
                }
                if request.reason.trim().is_empty() {
                    c.fail(format!("permissions[{i}].reason"), "say which local service it uses and why");
                }
            }
        }
        for (i, h) in m.hooks.iter().enumerate() {
            let path = format!("hooks[{i}]");
            match hook_definition(&h.hook) {
                None => c.fail(&path, format!("unknown hook {}", h.hook)),
                Some(def) if def.mode != h.mode => {
                    c.fail(&path, format!("{} is a {:?} hook", h.hook, def.mode))
                }
                _ => {}
            }
            if !(-100..=100).contains(&h.priority) {
                c.fail(&path, "priority must be within -100..=100");
            }
            if !c.permitted(
                |g| matches!(g, Permission::Intercept { hooks } if hooks.contains(&h.hook)),
            ) {
                c.fail(
                    &path,
                    format!("needs an intercept permission for {}", h.hook),
                );
            }
            c.when(format!("{path}.when"), &h.when);
        }
        for (i, e) in m.events.iter().enumerate() {
            let path = format!("events[{i}]");
            let family = e.event.strip_suffix(".*");
            let known = EVENTS.contains(&e.event.as_str())
                || family.is_some_and(|f| EVENTS.iter().any(|ev| ev.starts_with(&format!("{f}."))))
                || e.event.split('.').count() > 3;
            if !known {
                c.fail(&path, format!("unknown event {}", e.event));
            }
            if e.class == crate::scheduler::Class::Interactive {
                c.fail(&path, "event handlers never run at the interactive class");
            }
            c.when(format!("{path}.when"), &e.when);
        }

        let cx = &m.contributes;
        let mut names = BTreeSet::new();
        for (i, a) in cx.actions.iter().enumerate() {
            let path = format!("contributes.actions[{i}]");
            if !c.first_party() && !a.name.starts_with(&format!("{}.", m.id)) {
                c.fail(&path, "a third-party action name starts with the plugin id");
            }
            if !names.insert(&a.name) {
                c.fail(&path, format!("duplicate action {}", a.name));
            }
            if a.params.get("type").and_then(|t| t.as_str()) != Some("object") {
                c.fail(&path, "params must be an object schema");
            }
            if a.destructive && !a.mutates {
                c.fail(&path, "a destructive action mutates");
            }
            if !a.expose && c.first_party() {
                c.fail(&path, "first-party plugins expose every action to API, MCP and CLI clients");
            }
            c.when(format!("{path}.when"), &a.when);
        }
        for (i, item) in cx.menus.iter().enumerate() {
            // A first-party plugin's entries may also name the shell commands it owns (the menu bar's).
            if !c.own_command(&item.action) {
                c.callable(format!("contributes.menus[{i}].action"), &item.action);
            }
            c.when(format!("contributes.menus[{i}].when"), &item.when);
        }
        for (i, k) in cx.keybindings.iter().enumerate() {
            // A first-party plugin also binds the shell commands it owns (its palette rows).
            if !c.own_command(&k.action) {
                c.callable(format!("contributes.keybindings[{i}].action"), &k.action);
            }
            c.when(format!("contributes.keybindings[{i}].when"), &k.when);
            c.chord(format!("contributes.keybindings[{i}].mac"), &k.mac);
            if let Some(other) = &k.other {
                c.chord(format!("contributes.keybindings[{i}].other"), other);
            }
        }
        let mut service_ids = std::collections::BTreeSet::new();
        for (i, s) in cx.system_services.iter().enumerate() {
            let at = format!("contributes.systemServices[{i}]");
            if s.id.is_empty() || s.id.len() > 32 || !s.id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') || !service_ids.insert(s.id.clone()) {
                c.fail(format!("{at}.id"), "a unique [a-z0-9-] id of 1 to 32 characters");
            }
            if s.title.trim().is_empty() || s.title.chars().count() > 60 || s.title.contains('/') {
                c.fail(format!("{at}.title"), "1 to 60 characters, no slash");
            }
            if !c.own_action(&s.action) {
                c.fail(format!("{at}.action"), "a Services menu entry runs the plugin's own action");
            }
            if !c.permitted(|g| matches!(g, Permission::Os { services } if services.contains(&crate::permission::OsService::SystemServices))) {
                c.fail(at, "needs the os permission with systemServices");
            }
        }
        for (i, s) in cx.share_targets.iter().enumerate() {
            c.callable(format!("contributes.shareTargets[{i}].action"), &s.action);
            c.when(format!("contributes.shareTargets[{i}].when"), &s.when);
        }
        for (i, h) in cx.hosts.iter().enumerate() {
            c.ui(format!("contributes.hosts[{i}].ui"), &h.ui);
            c.when(format!("contributes.hosts[{i}].when"), &h.when);
        }
        for (i, p) in cx.panels.iter().enumerate() {
            c.ui(format!("contributes.panels[{i}].ui"), &p.ui);
            c.when(format!("contributes.panels[{i}].when"), &p.when);
        }
        for (i, s) in cx.inspector_sections.iter().enumerate() {
            c.ui(format!("contributes.inspectorSections[{i}].ui"), &s.ui);
            c.when(format!("contributes.inspectorSections[{i}].when"), &s.when);
        }
        for (i, v) in cx.views.iter().enumerate() {
            c.ui(format!("contributes.views[{i}].ui"), &v.ui);
        }
        for (i, t) in cx.column_types.iter().enumerate() {
            for ui in [&t.cell, &t.editor].into_iter().flatten() {
                c.ui(format!("contributes.columnTypes[{i}]"), ui);
            }
            if t.sort_key.as_deref().is_some_and(|p| !valid_json_path(p)) {
                c.fail(
                    format!("contributes.columnTypes[{i}].sortKey"),
                    "use a $.member.path",
                );
            }
        }
        for (i, s) in cx.search_providers.iter().enumerate() {
            c.callable(
                format!("contributes.searchProviders[{i}].action"),
                &s.action,
            );
        }
        for (i, s) in cx.citation_styles.iter().enumerate() {
            c.package_path(format!("contributes.citationStyles[{i}].path"), &s.path);
        }
        let mut activity_ids = BTreeSet::new();
        for (i, item) in cx.activity_items.iter().enumerate() {
            let path = format!("contributes.activityItems[{i}]");
            if !crate::layout::valid_id(&item.id) || !activity_ids.insert(item.id.as_str()) {
                c.fail(&path, "an activity item id is 1 to 32 characters of a-z, 0-9 and -, unique in the plugin");
            }
            if item.title.trim().is_empty() || item.title.chars().count() > 40 {
                c.fail(&path, "an activity item's title is 1 to 40 characters");
            }
            if item.icon.trim().is_empty() || item.action.trim().is_empty() {
                c.fail(&path, "an activity item has an icon and an action");
            }
            c.when(format!("{path}.when"), &item.when);
        }
        let mut quick_ids = BTreeSet::new();
        for (i, q) in cx.quick_actions.iter().enumerate() {
            let path = format!("contributes.quickActions[{i}]");
            if !crate::layout::valid_id(&q.id) || !quick_ids.insert(q.id.as_str()) {
                c.fail(&path, "a quick action id is 1 to 32 characters of a-z, 0-9 and -, unique in the plugin");
            }
            if q.title.trim().is_empty() || q.title.chars().count() > 40 {
                c.fail(&path, "a quick action's title is 1 to 40 characters");
            }
            if q.icon.trim().is_empty() {
                c.fail(&path, "a quick action has an icon");
            }
            if q.params.as_ref().is_some_and(|p| !p.is_object()) {
                c.fail(format!("{path}.params"), "a quick action's params are an object");
            }
            // A first-party plugin's quick actions may also run the shell commands it owns.
            if !c.own_command(&q.command) {
                c.callable(format!("{path}.command"), &q.command);
            }
        }
        let mut help_ids = BTreeSet::new();
        for (i, topic) in cx.help.iter().enumerate() {
            let path = format!("contributes.help[{i}]");
            if !crate::layout::valid_id(&topic.id) || !help_ids.insert(topic.id.as_str()) {
                c.fail(&path, "a help topic id is 1 to 32 characters of a-z, 0-9 and -, unique in the plugin");
            }
            if topic.title.trim().is_empty() || topic.title.chars().count() > 48 {
                c.fail(&path, "a help topic's title is 1 to 48 characters");
            }
            if topic.summary.trim().is_empty() || topic.summary.chars().count() > 280 {
                c.fail(&path, "a help topic's summary is 1 to 280 characters");
            }
            if topic.explain.is_some() && !c.first_party() {
                c.fail(&path, "only first-party help topics name an in-app explanation");
            }
            for (j, link) in topic.links.iter().enumerate() {
                let host = link.url.strip_prefix("https://").map(|rest| rest.split(['/', '?', '#']).next().unwrap_or(""));
                if link.label.trim().is_empty() || link.label.chars().count() > 60 || host.is_none_or(|h| h.is_empty() || h.contains(char::is_whitespace)) {
                    c.fail(format!("{path}.links[{j}]"), "a help link has a label of 1 to 60 characters and an https address");
                }
            }
        }
        for (i, s) in cx.status_items.iter().enumerate() {
            c.when(format!("contributes.statusItems[{i}].when"), &s.when);
        }
        for (i, k) in cx.context_keys.iter().enumerate() {
            if !k.key.starts_with(&format!("{}.", m.id)) {
                c.fail(
                    format!("contributes.contextKeys[{i}]"),
                    "context keys start with the plugin id",
                );
            }
        }
        let mut pairs = BTreeSet::new();
        let mut theme_ids = BTreeSet::new();
        for (i, theme) in cx.themes.iter().enumerate() {
            let path = format!("contributes.themes[{i}]");
            if !theme_ids.insert(theme.id.as_str()) {
                c.fail(&path, format!("theme id {} is used twice", theme.id));
            }
            if theme.title.trim().is_empty() || theme.title.len() > 40 || crate::theme::slug(&theme.title).is_empty() {
                c.fail(&path, "a theme's title is 1 to 40 characters with letters or digits");
            }
            if !pairs.insert((crate::theme::slug(&theme.title), theme.appearance)) {
                c.fail(&path, format!("{} already has a {:?} entry; a theme is one light and one dark entry", theme.title, theme.appearance));
            }
            for (token, value) in &theme.tokens {
                if let Err(why) = crate::theme::check_token(token, value) {
                    // The first words stay stable for callers matching on them.
                    let lead = if token.starts_with("kx-font") { "" } else { "tokens are kx-* names with plain values, never CSS: " };
                    c.fail(format!("{path}.tokens.{token}"), format!("{lead}{why}"));
                }
            }
            for (slot, props) in &theme.slots {
                if !THEME_SLOTS.contains(&slot.as_str()) {
                    c.fail(format!("{path}.slots.{slot}"), "unknown component slot");
                    continue;
                }
                for (prop, value) in props {
                    if let Err(why) = crate::theme::check_slot(slot, *prop, value) {
                        c.fail(format!("{path}.slots.{slot}"), format!("slot values are tokens or plain values, never CSS: {why}"));
                    }
                }
            }
            let mut roles = BTreeSet::new();
            for (f, font) in theme.fonts.iter().enumerate() {
                let fpath = format!("{path}.fonts[{f}]");
                if !roles.insert(font.role) {
                    c.fail(&fpath, "one font per role");
                }
                c.font_family(&fpath, &font.family);
                for (j, file) in font.files.iter().enumerate() {
                    c.font_file(format!("{fpath}.files[{j}]"), file);
                }
            }
            for issue in crate::theme::mode_issues(theme, &cx.themes).into_iter().chain(crate::theme::layout_issues(theme, &cx.themes)) {
                c.fail(format!("{path}.{}", issue.0), issue.1);
            }
        }
        let mut families = BTreeSet::new();
        for (i, font) in cx.fonts.iter().enumerate() {
            let path = format!("contributes.fonts[{i}]");
            c.font_family(&path, &font.family);
            if !families.insert(font.family.to_lowercase()) {
                c.fail(&path, format!("the font family {} is contributed twice", font.family));
            }
            if font.files.is_empty() || font.files.len() > 16 {
                c.fail(&path, "a font package has 1 to 16 files, one per face");
            }
            let mut faces = BTreeSet::new();
            for (j, file) in font.files.iter().enumerate() {
                c.font_file(format!("{path}.files[{j}]"), file);
                if !faces.insert((file.weight, file.italic)) {
                    c.fail(format!("{path}.files[{j}]"), "one file per weight and style");
                }
            }
            let mut roles = BTreeSet::new();
            if !font.roles.iter().all(|r| roles.insert(*r)) {
                c.fail(format!("{path}.roles"), "each role once");
            }
            let spdx = !font.license.is_empty() && font.license.len() <= 64 && font.license.chars().all(|ch| ch.is_ascii_alphanumeric() || "-.+ ()".contains(ch));
            if !spdx {
                c.fail(format!("{path}.license"), "the licence is an SPDX id such as OFL-1.1");
            }
        }
        if let Some(browser) = &cx.browser {
            let extractors: BTreeSet<&str> = cx.extractors.iter().map(|e| e.id.as_str()).collect();
            for (i, rule) in browser.sites.iter().enumerate() {
                let path = format!("contributes.browser.sites[{i}]");
                let covered = rule.capabilities.iter().all(|cap| {
                    c.permitted(|g| matches!(g, Permission::BrowserPage { capabilities, sites }
                        if capabilities.contains(cap) && rule.matches.iter().all(|s| sites.contains(s))))
                });
                if !covered {
                    c.fail(
                        &path,
                        "each capability on each site needs a browserPage permission",
                    );
                }
                if rule
                    .extractor
                    .as_deref()
                    .is_some_and(|e| !extractors.contains(e))
                {
                    c.fail(&path, "names an extractor the plugin does not declare");
                }
            }
            for (i, a) in browser.page_actions.iter().enumerate() {
                c.callable(
                    format!("contributes.browser.pageActions[{i}].action"),
                    &a.action,
                );
                let covered = a.capabilities.iter().all(|cap| {
                    c.permitted(|g| matches!(g, Permission::BrowserPage { capabilities, sites }
                        if capabilities.contains(cap) && a.matches.iter().all(|s| sites.contains(s))))
                });
                if !covered {
                    c.fail(
                        &format!("contributes.browser.pageActions[{i}]"),
                        "each capability on each site needs a browserPage permission",
                    );
                }
            }
            for (i, s) in browser.panel_sections.iter().enumerate() {
                c.callable(format!("contributes.browser.panelSections[{i}].render"), &s.render);
            }
            for (i, f) in browser.save_fields.iter().enumerate() {
                c.callable(format!("contributes.browser.saveFields[{i}].action"), &f.action);
                if (f.input == crate::SaveFieldInput::Choice) == f.options.is_empty() {
                    c.fail(&format!("contributes.browser.saveFields[{i}].options"), "a choice lists its options; other inputs have none");
                }
            }
        }

        if let Some(data) = &m.data {
            if data.version == 0 {
                c.fail("data.version", "record versions start at 1");
            }
            if data.version > 1 && data.upgrade.is_none() {
                c.fail(
                    "data.upgrade",
                    "an upgrade export is required once version > 1",
                );
            }
            let mut indexes: Vec<(String, &crate::JsonIndex)> = Vec::new();
            if let Some(fields) = &data.item_fields {
                indexes.extend(
                    fields
                        .indexes
                        .iter()
                        .map(|x| ("data.itemFields".to_string(), x)),
                );
            }
            let mut collections = BTreeSet::new();
            for (i, col) in data.collections.iter().enumerate() {
                if !collections.insert(&col.name) {
                    c.fail(format!("data.collections[{i}]"), "duplicate collection");
                }
                indexes.extend(
                    col.indexes
                        .iter()
                        .map(|x| (format!("data.collections[{i}]"), x)),
                );
            }
            for (path, index) in indexes {
                if index.paths.is_empty() || index.paths.iter().any(|p| !valid_json_path(p)) {
                    c.fail(
                        format!("{path}.indexes.{}", index.name),
                        "index paths are $.member.paths",
                    );
                }
            }
        }
        if let Some(s) = &m.scheduling {
            if !(1..=100).contains(&s.share) {
                c.fail("scheduling.share", "share is 1..=100");
            }
            if s.resident.is_some() && !c.permitted(|g| matches!(g, Permission::Resident)) {
                c.fail("scheduling.resident", "needs the resident permission");
            }
            if !s.jobs.is_empty() && !c.permitted(|g| matches!(g, Permission::Background)) {
                c.fail("scheduling.jobs", "needs the background permission");
            }
            for (i, job) in s.jobs.iter().enumerate() {
                if !c.own_action(&job.action) {
                    c.fail(
                        format!("scheduling.jobs[{i}].action"),
                        "jobs run the plugin's own actions",
                    );
                }
                c.when(format!("scheduling.jobs[{i}].when"), &job.when);
                // A job that ignores the person and the Mac is Key's own (its former timers).
                if job.grace == crate::JobGrace::None && !c.first_party() {
                    c.fail(format!("scheduling.jobs[{i}].grace"), "only first-party jobs run without a grace");
                }
                if job.every_secs == 0 {
                    c.fail(format!("scheduling.jobs[{i}].everySecs"), "a job runs at most once a second");
                }
            }
            // The desktop host's command lanes are Key's own: only first-party crates answer commands.
            if !s.commands.is_empty() && !c.first_party() {
                c.fail("scheduling.commands", "only first-party packages schedule host commands");
            }
            for (i, command) in s.commands.iter().enumerate() {
                if command.command.is_empty() || !command.command.chars().all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '_') {
                    c.fail(format!("scheduling.commands[{i}].command"), "a host command's exact name, or a family prefix ending in _");
                }
                // A notice's values come from the command's arguments, its result or its name.
                let path_ok = |p: &str| p == "command" || ["args.", "result."].iter().any(|root| p.strip_prefix(root).is_some_and(|rest| !rest.is_empty() && rest.split('.').all(|s| !s.is_empty())));
                for (j, notice) in command.notices.iter().enumerate() {
                    if notice.channel.is_empty() || !notice.channel.chars().all(|ch| ch.is_ascii_lowercase() || ch == '-') {
                        c.fail(format!("scheduling.commands[{i}].notices[{j}].channel"), "a renderer channel (kebab-case)");
                    }
                    for (field, paths) in notice.payload.iter().flat_map(|p| p.0.iter()) {
                        if field == "workspaceId" || paths.is_empty() || !paths.iter().all(|p| path_ok(p)) {
                            c.fail(format!("scheduling.commands[{i}].notices[{j}].payload.{field}"), "paths under args., result. or command (workspaceId is always set)");
                        }
                    }
                    if notice.when.as_ref().is_some_and(|w| w.path == "command" || !path_ok(&w.path)) {
                        c.fail(format!("scheduling.commands[{i}].notices[{j}].when.path"), "a path under args. or result.");
                    }
                }
            }
        }
        if c.issues.is_empty() {
            Ok(())
        } else {
            Err(c.issues)
        }
    }
}
