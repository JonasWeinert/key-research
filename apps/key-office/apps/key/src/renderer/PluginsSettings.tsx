// Key Settings › Plugins (docs/architecture/plugins.md §10): every core and app plugin with its
// layer, publisher, version, what it contributes and the permissions it asks for, a switch for
// each app plugin, and a page per plugin. What a plugin contributes is read from the shell's
// contribution points, so it is what the plugin really adds to this window. The switches go to
// the kernel's lifecycle (contributions/lifecycle.ts); a switched-off plugin's views, rows and
// items leave at once. Another plugin can contribute a page beside the list (the activity
// monitor, K3) as a settings page in the `plugins` window.
import { Fragment, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { OverflowTabs } from "@key/design-system/overflow";
import { Icon, isIconName, type IconName } from "./icons";
import { Group, Row } from "./Settings";
import { settingsPages } from "./settings-catalog";
import { permissionLabel } from "./plugin-permissions";
import { ownedSources, pluginManifests, type PluginManifest } from "./contributions/plugin-manifests";
import { dependenciesOf, dependentsOf, installedPlugins, isPluginEnabled, isSwitchable, kernelPlugins, pluginLoadRefusal, pluginsRevision, subscribePlugins } from "./contributions/lifecycle";
import { SeamProviders } from "./SeamProviders";
import { PLUGIN_UNINSTALLED } from "./PluginUninstallSheet";
import { PLUGIN_INSTALL_REQUEST, PluginInstallSheet, installSummary, takePluginInstallRequest } from "./PluginInstallSheet";
import { shellUi } from "./actions-shell";
import { INSTALL_PLUGIN_DIALOG } from "../shared/actions-os";
import { menus } from "./contributions/menus";
import { views } from "./contributions/views";
import { panels } from "./contributions/panels";
import { sidebar } from "./contributions/sidebar";
import { statusItems } from "./contributions/status";
import { inspectorSections } from "./contributions/inspector";
import { columnTypes } from "./contributions/column-types";
import { seam, SHELL_SHARE_TARGETS, type ShellShareTargets } from "./contributions/seams";
import { SiteAccess } from "./SiteAccess";
import { PluginSecrets } from "./PluginSecrets";
import "./plugins-settings.css";

const LAYER_LABEL: Record<string, string> = { core: "Core plugin", app: "App plugin", user: "Installed plugin" };
/** Key's own plugins, then the installed ones the kernel knows (third-party packages). */
const allPlugins = (): PluginManifest[] => [...pluginManifests, ...installedPlugins()];
const nameOf = (id: string) => allPlugins().find((m) => m.id === id)?.name ?? id;
const list = (names: string[]) => (names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** What a plugin adds to Key, by contribution point, from the points themselves. */
function contributions(id: string): { label: string; items: string[] }[] {
  const of = <D extends object>(point: { registered(): readonly { owner: string; data: D }[] }, name: (d: D) => string) =>
    point.registered().filter((c) => c.owner === id).map((c) => name(c.data));
  const pages = settingsPages.registered().filter((c) => c.owner === id && (c.native.window === "app" || c.native.window === "workspace"));
  const shareTargets = seam<ShellShareTargets>(SHELL_SHARE_TARGETS)?.shareTargets;
  const groups = [
    { label: "Tabs", items: of(views, (d) => d.title) },
    { label: "Sidebar", items: of(sidebar, (d) => d.title) },
    { label: "Panels", items: of(panels, (d) => d.title) },
    { label: "Status bar", items: of(statusItems, (d) => d.id) },
    { label: "Inspector", items: of(inspectorSections, (d) => d.title) },
    { label: "Database columns", items: of(columnTypes, (d) => d.title) },
    { label: "Settings", items: pages.map((c) => `${c.native.window === "workspace" ? "Workspace Settings" : "Key Settings"} › ${c.data.title}`) },
    { label: "Commands and menus", items: [...new Set(of(menus, (d) => d.title ?? d.action))] },
    { label: "Share", items: shareTargets ? of(shareTargets, (d) => d.title) : [] },
  ];
  return groups.filter((g) => g.items.length);
}

/** First-party plugins' icons: what each is about. */
const ICONS: Record<string, IconName> = {
  "org.key.ai": "chip", "org.key.citations": "cite", "org.key.databases": "database", "org.key.office": "fileDoc", "org.key.files": "folder",
  "org.key.media": "image", "org.key.metadata": "tag", "org.key.notes": "note", "org.key.pdf": "filePdf", "org.key.search": "search", "org.key.web": "globe",
  "org.key.access": "institution", "org.key.agent": "sparkle", "org.key.api": "key", "org.key.bibtex": "bibliography", "org.key.canvas": "canvas", "org.key.cli": "terminal",
  "org.key.endnote": "references", "org.key.feeds": "feed", "org.key.fill": "wand", "org.key.library": "books", "org.key.literature": "databaseSearch",
  "org.key.reading": "bookmark", "org.key.review": "review", "org.key.zotero": "zotero",
};
/** The icon a plugin shows as: its own, else its settings page's or first tab's, else a puzzle piece. */
function pluginIcon(id: string): IconName {
  if (ICONS[id]) return ICONS[id];
  const icon = settingsPages.registered().find((c) => c.owner === id)?.data.icon ?? views.registered().find((c) => c.owner === id)?.data.icon;
  return isIconName(icon) ? icon : "puzzle";
}

const usePlugins = () => useSyncExternalStore(subscribePlugins, pluginsRevision, pluginsRevision);

const SELECTED = "key.settings.plugins.selected";
const TAB = "key.settings.plugins.tab";
function readSelected() {
  try {
    return sessionStorage.getItem(SELECTED) ?? undefined;
  } catch {
    return undefined;
  }
}

export default function PluginsSettings() {
  usePlugins();
  const [selected, setSelectedState] = useState<string | undefined>(() => {
    const id = readSelected();
    return allPlugins().some((m) => m.id === id) ? id : undefined;
  });
  const setSelected = (id: string | undefined) => {
    setSelectedState(id);
    try {
      if (id) sessionStorage.setItem(SELECTED, id);
      else sessionStorage.removeItem(SELECTED);
    } catch { /* private mode */ }
  };
  const [note, setNote] = useState<{ id: string; text: string }>();
  const [failure, setFailure] = useState("");
  // An uninstall finished (the plugin page's sheet): back to the list, which says so.
  const [uninstalled, setUninstalled] = useState("");
  useEffect(() => {
    const done = (e: Event) => {
      setSelected(undefined);
      setUninstalled((e as CustomEvent<{ text: string }>).detail.text);
    };
    window.addEventListener(PLUGIN_UNINSTALLED, done);
    return () => window.removeEventListener(PLUGIN_UNINSTALLED, done);
  }, []);
  // M2's install: a package folder chosen in the open panel (os.dialog.open), then the sheet.
  const [installing, setInstalling] = useState<string>();
  const [installed, setInstalled] = useState("");
  const chooseInstall = () => {
    setFailure("");
    setInstalled("");
    void shellUi.openDialog(INSTALL_PLUGIN_DIALOG).then(
      ([path]) => { if (path) setInstalling(path); },
      (error) => setFailure(String(error instanceof Error ? error.message : error)),
    );
  };
  // The palette's "Install Plugin…" opened Settings here.
  useEffect(() => {
    const asked = () => { if (takePluginInstallRequest()) { setSelected(undefined); setTab("plugins"); chooseInstall(); } };
    asked();
    window.addEventListener(PLUGIN_INSTALL_REQUEST, asked);
    return () => window.removeEventListener(PLUGIN_INSTALL_REQUEST, asked);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The kernel decides every switch; while it is down nothing can change.
  const [kernelDown, setKernelDown] = useState(false);
  useEffect(() => {
    const status = (window as unknown as { key?: { kernelStatus?(): Promise<{ running: boolean }> } }).key?.kernelStatus;
    if (status) void status().then((s) => setKernelDown(!s.running)).catch(() => setKernelDown(true));
  }, []);
  const toggle = (m: PluginManifest, enabled: boolean) => {
    setFailure("");
    void kernelPlugins
      .setEnabled({ pluginId: m.id, enabled })
      .then(({ alsoChanged }) =>
        setNote(alsoChanged.length ? { id: m.id, text: enabled ? `${list(alsoChanged.map(nameOf))} ${alsoChanged.length > 1 ? "were" : "was"} turned on too: ${m.name} needs ${alsoChanged.length > 1 ? "them" : "it"}.` : `${list(alsoChanged.map(nameOf))} ${alsoChanged.length > 1 ? "were" : "was"} turned off too: ${alsoChanged.length > 1 ? "they need" : "it needs"} ${m.name}.` } : undefined),
      )
      .catch((error) => setFailure(String(error instanceof Error ? error.message : error)));
  };
  // A page another plugin contributes beside the list (the activity monitor).
  const extra = settingsPages.all().filter((c) => c.native.window === "plugins" && c.native.render);
  const [tab, setTabState] = useState(() => {
    try {
      return sessionStorage.getItem(TAB) ?? "plugins";
    } catch {
      return "plugins";
    }
  });
  const setTab = (id: string) => {
    setTabState(id);
    try { sessionStorage.setItem(TAB, id); } catch { /* private mode */ }
  };
  useEffect(() => {
    if (tab !== "plugins" && !extra.some((c) => c.native.section === tab)) setTab("plugins");
  }, [tab, extra.length]);

  const shown = allPlugins().find((m) => m.id === selected);
  if (shown) return <PluginDetail plugin={shown} onBack={() => setSelected(undefined)} onToggle={(on) => toggle(shown, on)} note={note?.id === shown.id ? note.text : undefined} failure={failure} />;

  const page = extra.find((c) => c.native.section === tab);
  return (
    <>
      {extra.length > 0 && (
        <div className="kx-plugins-tabs">
          <OverflowTabs label="Plugins" size="small" value={tab} onChange={(id) => setTab(String(id))} tabs={[{ id: "plugins", label: "Plugins" }, ...extra.map((c) => ({ id: c.native.section, label: c.data.title }))]} />
        </div>
      )}
      {page?.native.render ? (
        page.native.render({ workspaces: [] })
      ) : (
        <>
          <p className="kx-plugins-intro">Plugins add Key's views, sidebar rows, status items and settings. Plugins with a switch can be turned off: what they add leaves Key until you switch them on again, and what they keep stays.</p>
          {kernelDown && <p className="kx-plugins-failure" role="alert">Key's kernel is not running, so plugins cannot be switched until it restarts.</p>}
          {failure && <p className="kx-plugins-failure" role="alert">{failure}</p>}
          {uninstalled && <p className="kx-plugins-done" role="status">{uninstalled}</p>}
          {installed && <p className="kx-plugins-done" role="status">{installed}</p>}
          {(["core", "app", "user"] as const).map((layer) => {
            const group = allPlugins().filter((m) => m.layer === layer);
            if (!group.length) return null;
            return (
              <Group key={layer} title={layer === "core" ? "Core" : layer === "app" ? "App" : "Installed"} footer={layer === "core" ? "Core plugins are what Key's own views are made of." : layer === "user" ? "Installed plugins start off. Uninstall one from its page." : undefined}>
                {group.map((m) => (
                  <PluginRow key={m.id} plugin={m} onOpen={() => setSelected(m.id)} onToggle={(on) => toggle(m, on)} note={note?.id === m.id ? note.text : undefined} />
                ))}
              </Group>
            );
          })}
          <Group title="Install" footer="A plugin you install is added turned off. Uninstall it from its page.">
            <Row label="Install a plugin" detail="From its package folder on this Mac: the folder with its manifest.json.">
              <button type="button" className="kx-settings-button" disabled={kernelDown} onClick={chooseInstall}>Install Plugin…</button>
            </Row>
          </Group>
          <SiteAccess nameOf={nameOf} />
          <PluginInstallSheet
            path={installing}
            nameOf={nameOf}
            onClose={() => setInstalling(undefined)}
            onDone={(answer) => {
              setInstalling(undefined);
              setInstalled(installSummary(answer));
              void kernelPlugins.list().catch(() => undefined);
            }}
          />
          <p className="kx-settings-footnote kx-plugins-foot">The kernel and the shell are part of Key and always run.</p>
        </>
      )}
    </>
  );
}

function PluginSwitch({ plugin, onToggle }: { plugin: PluginManifest; onToggle: (on: boolean) => void }) {
  if (!isSwitchable(plugin)) return <span className="kx-plugins-state">On</span>;
  // An installed package that changed on disk stays off until it is installed again (M2).
  const refused = pluginLoadRefusal(plugin.id);
  return <input type="checkbox" className="kx-switch" aria-label={`${plugin.name} on`} checked={!refused && isPluginEnabled(plugin.id)} disabled={!!refused} onChange={(e) => onToggle(e.target.checked)} />;
}

function PluginRow({ plugin, onOpen, onToggle, note }: { plugin: PluginManifest; onOpen: () => void; onToggle: (on: boolean) => void; note?: string }) {
  const refused = pluginLoadRefusal(plugin.id);
  const enabled = !refused && isPluginEnabled(plugin.id);
  const needed = dependentsOf(plugin.id).filter(isPluginEnabled);
  return (
    <div className="kx-settings-row kx-plugins-row" data-enabled={enabled || undefined}>
      <button className="kx-plugins-open" onClick={onOpen} aria-label={`${plugin.name}: details`}>
        <span className="kx-plugins-glyph" data-layer={plugin.layer}>
          <Icon name={pluginIcon(plugin.id)} size={12} />
        </span>
        <span className="kx-plugins-text">
          <span>{plugin.name}</span>
          <small className={refused ? "kx-plugins-refused" : undefined}>{note ?? refused ?? (needed.length && enabled ? `${plugin.description} ${list(needed.map(nameOf))} ${needed.length > 1 ? "need" : "needs"} it.` : plugin.description)}</small>
        </span>
      </button>
      {/* The value first, then the chevron (as macOS lists do); the whole row opens the page. */}
      <div className="kx-settings-control">
        <PluginSwitch plugin={plugin} onToggle={onToggle} />
      </div>
      <Icon name="chevronRight" size={10} className="kx-plugins-chevron" aria-hidden="true" />
    </div>
  );
}

function PluginDetail({ plugin, onBack, onToggle, note, failure }: { plugin: PluginManifest; onBack: () => void; onToggle: (on: boolean) => void; note?: string; failure: string }) {
  const enabled = isPluginEnabled(plugin.id);
  const needs = dependenciesOf(plugin.id);
  const neededBy = dependentsOf(plugin.id);
  const owns = plugin.owns ?? {};
  const counts: [number, string, string][] = [
    [owns.actions?.length ?? 0, "action", "actions"],
    [owns.commands?.length ?? 0, "command", "commands"],
    [ownedSources(plugin).length, "source file or folder", "source files and folders"],
    [owns.crates?.length ?? 0, "Rust crate", "Rust crates"],
  ];
  const added = contributions(plugin.id);
  const switchable = isSwitchable(plugin);
  const refused = pluginLoadRefusal(plugin.id);
  const state: ReactNode = refused
    ? refused
    : !switchable
    ? "Always on: it is part of Key."
    : enabled
      ? neededBy.filter(isPluginEnabled).length
        ? `Turning it off also turns off ${list(neededBy.filter(isPluginEnabled).map(nameOf))}.`
        : "What it adds leaves Key when you switch it off, without a restart."
      : needs.some((d) => !isPluginEnabled(d))
        ? `Turning it on also turns on ${list(needs.filter((d) => !isPluginEnabled(d)).map(nameOf))}.`
        : "Off. Its views, rows and items are hidden until you switch it on.";
  return (
    <div className="kx-plugins-detail">
      <button className="kx-settings-link kx-plugins-back" onClick={onBack}>
        <Icon name="chevronLeft" size={10} />
        Plugins
      </button>
      <div className="kx-plugins-head">
        <span className="kx-plugins-glyph kx-plugins-glyph-large" data-layer={plugin.layer}>
          <Icon name={pluginIcon(plugin.id)} size={20} />
        </span>
        <div>
          <h2>{plugin.name}</h2>
          <p>{plugin.description}</p>
          <small>
            {LAYER_LABEL[plugin.layer] ?? plugin.layer} · {plugin.publisher.name} · Version {plugin.version} · <span className="kx-plugins-id">{plugin.id}</span>
          </small>
        </div>
      </div>
      {failure && <p className="kx-plugins-failure" role="alert">{failure}</p>}
      <Group>
        <Row label={enabled ? "On" : "Off"} detail={note ?? state}>
          <PluginSwitch plugin={plugin} onToggle={onToggle} />
        </Row>
      </Group>
      <SeamProviders pluginId={plugin.id} nameOf={nameOf} />
      <Group title="Adds to Key" footer={added.length ? undefined : "Nothing in this window yet: its work runs in Key's engine."}>
        {added.map((g) => (
          <Row key={g.label} label={g.label} detail={list(g.items)} />
        ))}
      </Group>
      <Group title="Permissions">
        {plugin.permissions?.length ? (
          plugin.permissions.map((p, i) => <Row key={i} label={permissionLabel(p.permission, nameOf)} detail={`${p.reason}${p.optional ? " Optional." : ""}`} />)
        ) : (
          <Row label="None" detail="It uses only what every plugin may: its own data and Key's actions." />
        )}
      </Group>
      <SiteAccess pluginId={plugin.id} nameOf={nameOf} />
      {plugin.permissions?.some((p) => p.permission.kind === "secrets") && <PluginSecrets pluginId={plugin.id} pluginName={plugin.name} />}
      {(needs.length > 0 || neededBy.length > 0) && (
        <Group title="Depends on">
          {needs.map((id) => <Row key={id} label={nameOf(id)} detail={`${plugin.name} needs it to run.`} />)}
          {neededBy.map((id) => <Row key={id} label={nameOf(id)} detail={`Needs ${plugin.name}.`} />)}
        </Group>
      )}
      {/* Sections other plugins add to every plugin's page (K4's uninstall sheet for an installed
          plugin: keep its data dormant, export then delete, or delete; plugins/uninstall.tsx). */}
      {settingsPages
        .all()
        .filter((c) => c.native.window === "plugin" && c.native.render)
        .map((c) => (
          <Fragment key={c.data.id}>{c.native.render!({ workspaces: [], pluginId: plugin.id })}</Fragment>
        ))}
      <Group title="Owns" footer="Each action, command, file and crate in Key belongs to exactly one plugin.">
        {counts.filter(([n]) => n).map(([n, one, many]) => (
          <Row key={many} label={`${n.toLocaleString()} ${n === 1 ? one : many}`} />
        ))}
      </Group>
    </div>
  );
}
