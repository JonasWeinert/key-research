// Puts running sandboxed plugins' declared UI into the shell's contribution points (plugins.md
// §2.6, §4.3): inspector sections, panels, views and settings pages draw their kit trees (or
// webviews); menu entries are data whose action main runs as the plugin. Main lists only the
// plugins the person allowed (today: the developer flag).
import { useEffect, useState } from "react";
import type { Manifest, MenuItem, SettingsPage } from "@key/plugin-api";
import type { Json, Node } from "@key/plugin-ui/kit";
import { libraryAction } from "../actions-library";
import { contributeInspectorSection, type InspectorContext } from "../contributions/inspector";
import { contributeMenu, type PaletteContext } from "../contributions/menus";
import { contributePanel } from "../contributions/panels";
import { contributeView } from "../contributions/views";
import { isIconName, type IconName } from "../icons";
import type { ItemMenuContext } from "../item-menu";
import { toast } from "../item-actions";
import { contributeSettingsPage } from "../settings-catalog";
import { KitView } from "./KitView";
import { pluginUiBridge, PluginSurface, PluginWebview } from "./PluginSurface";
import "./plugin-ui.css";

export interface PluginSummary { id: string; name: string; version: string; contributes: NonNullable<Manifest["contributes"]> }

const icon = (name: string | null | undefined, fallback: IconName): IconName => (isIconName(name) ? name : fallback);
const PANEL_WIDTH = 320;

/** Reads a source's title for ItemRow (a library item the plugin names by id). */
const itemReader = (workspaceId: string) => async (id: string) => {
  try {
    const source = await libraryAction("library.source.get", { workspaceId, id });
    return source ? { title: source.title || "Untitled", subtitle: [source.creators?.[0]?.family ?? source.creators?.[0]?.literal, source.year].filter(Boolean).join(" · ") || undefined } : null;
  } catch {
    return null;
  }
};

/** What a plugin's inspector section is told about the inspected item. */
export const inspectorProps = (cx: InspectorContext): Json => ({
  workspaceId: cx.workspaceId,
  item: { kind: cx.item.kind, id: cx.item.id, title: cx.item.title ?? null, anchor: cx.item.anchor ?? null },
  selection: cx.items.map((i) => ({ kind: i.kind, id: i.id })),
});

/** What a plugin's item menu action receives. */
export const itemMenuParams = (item: MenuItem, cx: ItemMenuContext): Record<string, unknown> => ({
  ...(item.args && typeof item.args === "object" && !Array.isArray(item.args) ? item.args : {}),
  ...(cx.workspaceId ? { workspaceId: cx.workspaceId } : {}),
  ids: cx.items.map(({ item: i }) => i.id),
  items: cx.items.map(({ item: i, title }) => ({ kind: i.kind, id: i.id, title })),
});

/** A settings page from its JSON Schema, drawn with the kit (values live with the plugin). */
export function settingsTree(schema: SettingsPage["schema"], values: Record<string, Json>): Node {
  const properties = (schema.properties ?? {}) as Record<string, { type?: string; title?: string; description?: string; enum?: string[]; enumTitles?: string[]; default?: Json }>;
  const rows: Node[] = Object.entries(properties).map(([name, field]) => {
    const value = values[name] ?? field.default ?? null;
    const label = field.title ?? name;
    let control: Node;
    if (field.type === "boolean") control = { component: "Switch", props: { checked: value === true, onChange: { $handler: name } } };
    else if (field.enum) control = { component: "Select", props: { value: String(value ?? ""), options: field.enum.map((v, i) => ({ value: v, label: field.enumTitles?.[i] ?? v })), onChange: { $handler: name } } };
    else control = { component: "TextField", props: { value: value === null ? "" : String(value), placeholder: label, onChange: { $handler: name } } };
    return { component: "FieldRow", key: name, props: { label, ...(field.description ? { explanation: field.description } : {}) }, slots: { control: [control] } };
  });
  return { component: "Stack", props: { gap: "small" }, children: rows };
}

function SettingsForm({ plugin, page }: { plugin: PluginSummary; page: SettingsPage }) {
  const bridge = pluginUiBridge()!;
  const [values, setValues] = useState<Record<string, Json> | null>(null);
  useEffect(() => {
    void bridge.settings(plugin.id).then((stored) => setValues((stored ?? {}) as Record<string, Json>));
  }, [bridge, plugin.id]);
  if (!values) return null;
  const properties = (page.schema.properties ?? {}) as Record<string, { type?: string }>;
  const set = (name: string, raw: Json) => {
    const type = properties[name]?.type;
    const value = (type === "number" || type === "integer") && raw !== "" && Number.isFinite(Number(raw)) ? Number(raw) : raw;
    const next = { ...values, [name]: value };
    setValues(next);
    void bridge.settings(plugin.id, next);
  };
  return (
    <div className="kx-kit-settings key-ui-root">
      <KitView tree={settingsTree(page.schema, values)} host={{ dispatch: (handler, [value]) => set(handler, value), action: () => {}, asset: () => Promise.resolve(null), item: () => Promise.resolve(null) }} />
    </div>
  );
}

/** Contributes one plugin's UI; returns what takes it away again. */
export function contributePlugin(plugin: PluginSummary): () => void {
  const undo: (() => void)[] = [];
  const add = (fn: () => () => void) => {
    try {
      undo.push(fn());
    } catch (error) {
      console.warn(`[plugin ${plugin.id}] contribution refused: ${(error as Error).message}`);
    }
  };
  const c = plugin.contributes;
  for (const section of c.inspectorSections ?? []) {
    add(() => contributeInspectorSection(plugin.id, section, (cx) => (
      <section className="kx-inspector-section kx-kit-inspector" data-plugin={plugin.id}>
        <h4>{section.title}</h4>
        {section.ui.kind === "tree" ? <PluginSurface pluginId={plugin.id} pluginName={plugin.name} render={section.ui.render} props={inspectorProps(cx)} item={itemReader(cx.workspaceId)} /> : section.ui.kind === "webview" ? <PluginWebview pluginId={plugin.id} entry={section.ui.entry} /> : null}
      </section>
    )));
  }
  for (const panel of c.panels ?? []) {
    // The shell places panels at the agent-sidebar edge today (contributions/panels.tsx).
    if (panel.location !== "agentSidebar") continue;
    add(() => contributePanel(plugin.id, { ...panel, icon: icon(panel.icon, "puzzle") }, {
      width: PANEL_WIDTH,
      render: (cx) => (
        <div className="kx-kit-panel" data-plugin={plugin.id}>
          <header><h3>{panel.title}</h3></header>
          {panel.ui.kind === "tree" ? <PluginSurface fill pluginId={plugin.id} pluginName={plugin.name} render={panel.ui.render} props={{ workspaceId: cx.workspaceId, selection: cx.selection, view: (cx.content?.section as string | undefined) ?? null }} item={itemReader(cx.workspaceId)} /> : panel.ui.kind === "webview" ? <PluginWebview pluginId={plugin.id} entry={panel.ui.entry} /> : null}
        </div>
      ),
    }));
    add(() => contributeMenu<PaletteContext>(plugin.id, { menu: "palette", action: `${plugin.id}.panel.${panel.id}`, title: `Show ${panel.title}`, icon: panel.icon }, {
      label: (cx) => `${cx.panelOpen(panel.id) ? "Hide" : "Show"} ${panel.title}`,
      keywords: `${plugin.name} plugin panel`,
      run: (cx) => cx.togglePanel(panel.id),
    }));
  }
  for (const view of c.views ?? []) {
    add(() => contributeView<Record<string, unknown>>(plugin.id, view, (cx) => (
      <div className="kx-kit-view" data-plugin={plugin.id}>
        {view.ui.kind === "tree" ? <PluginSurface fill pluginId={plugin.id} pluginName={plugin.name} render={view.ui.render} props={{ workspaceId: cx.workspaceId, spec: JSON.parse(JSON.stringify(cx.spec ?? {})) as Json }} item={itemReader(cx.workspaceId)} /> : view.ui.kind === "webview" ? <PluginWebview pluginId={plugin.id} entry={view.ui.entry} /> : null}
      </div>
    )));
  }
  for (const item of c.menus ?? []) {
    if (item.menu !== "item/context" && item.menu !== "selection/context") continue;
    const entry: MenuItem = { ...item, group: "plugins", icon: icon(item.icon, "puzzle") };
    add(() => contributeMenu<ItemMenuContext>(plugin.id, entry, {
      shortcut: false,
      run: async (cx) => {
        const reply = await pluginUiBridge()!.menu(plugin.id, item.action, itemMenuParams(item, cx));
        if (!reply.ok) toast(`${plugin.name}: ${reply.error?.message ?? "the action failed"}`);
        else if (reply.result && typeof reply.result === "object" && typeof (reply.result as { message?: unknown }).message === "string") toast((reply.result as { message: string }).message);
      },
    }));
  }
  (c.settings ?? []).forEach((page) => {
    add(() => contributeSettingsPage(plugin.id, "app", 2, { id: `${plugin.id}.${page.id}`, label: page.title, icon: icon(page.icon, "puzzle"), keywords: `${plugin.name} plugin` }, () => <SettingsForm plugin={plugin} page={page} />));
  });
  return () => undo.forEach((fn) => fn());
}

/** Asks main for the running sandboxed plugins and contributes their UI. */
export async function registerSandboxedPlugins(): Promise<void> {
  const bridge = pluginUiBridge();
  if (!bridge) return;
  const plugins = (await bridge.plugins().catch(() => [])) as PluginSummary[];
  for (const plugin of Array.isArray(plugins) ? plugins : []) contributePlugin(plugin);
}
