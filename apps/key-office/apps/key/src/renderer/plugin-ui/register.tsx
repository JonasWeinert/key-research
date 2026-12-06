// Puts running sandboxed plugins' declared UI into the shell's contribution points (plugins.md
// §2.6, §4.3): inspector sections, panels (at the sidebar, inspector, drawer or agent-sidebar
// edge), views (with an opener in the sidebar and palette), database column types and settings
// pages draw their kit trees (or webviews); menu entries are data whose action main runs as the
// plugin. Main lists only the plugins the person allowed (today: the developer flag).
import { contributeQuickAction } from "../contributions/quick-actions";
import { useEffect, useState } from "react";
import type { Manifest, MenuItem, Panel, SettingsPage } from "@key/plugin-api";
import type { Json, Node } from "@key/plugin-ui/kit";
import { shellUi } from "../actions-shell";
import { contributeColumnType, type ColumnCellContext } from "../contributions/column-types";
import { contributeHost } from "../contributions/hosts";
import { contributeInspectorSection, type InspectorContext } from "../contributions/inspector";
import { contributeMenu, type PaletteContext, type TextSelectionContext } from "../contributions/menus";
import { contributePanel, type PanelContext } from "../contributions/panels";
import { contributeSidebarItem, contributeSidebarSection, type SidebarContext } from "../contributions/sidebar";
import { contributeView } from "../contributions/views";
import { Icon, isIconName, type IconName } from "../icons";
import type { ItemMenuContext } from "../item-menu";
import { toast } from "../item-actions";
import { contributeSettingsPage } from "../settings-catalog";
import { PluginConfirmHost } from "./ConfirmSheet";
import { pluginItemReader, pluginItemThumbnail, readsItems } from "./items";
import { KitView } from "./KitView";
import { pluginUiBridge, PluginSurface, PluginWebview } from "./PluginSurface";
import "./plugin-ui.css";

export interface PluginSummary { id: string; name: string; version: string; contributes: NonNullable<Manifest["contributes"]>; permissions?: Manifest["permissions"] }

const icon = (name: string | null | undefined, fallback: IconName): IconName => (isIconName(name) ? name : fallback);
const PANEL_WIDTH = 320;

/** ItemRow and `Image.src: "item:…"` for one plugin in one workspace (plugin-ui/items.ts). */
const itemHost = (plugin: PluginSummary, workspaceId: string | undefined) => {
  const permitted = readsItems(plugin.permissions);
  return workspaceId
    ? { item: pluginItemReader(workspaceId, permitted), itemImage: pluginItemThumbnail(workspaceId, permitted) }
    : { item: () => Promise.resolve(null), itemImage: () => Promise.resolve(null) };
};

/** What a plugin's panel is told about its window, wherever it is placed. */
const panelProps = (cx: Pick<PanelContext, "workspaceId" | "selection" | "content">, location: string): Json => ({
  workspaceId: cx.workspaceId,
  selection: cx.selection,
  view: (cx.content?.section as string | undefined) ?? null,
  location,
});

function PanelBody({ plugin, panel, props, workspaceId }: { plugin: PluginSummary; panel: Panel; props: Json; workspaceId?: string }) {
  if (panel.ui.kind === "webview") return <PluginWebview pluginId={plugin.id} entry={panel.ui.entry} />;
  if (panel.ui.kind !== "tree") return null;
  return <PluginSurface fill pluginId={plugin.id} pluginName={plugin.name} render={panel.ui.render} props={props} {...itemHost(plugin, workspaceId)} />;
}

/** A panel placed at `sidebar`: a section among the sidebar's, under a heading that folds it. */
function SidebarPanel({ plugin, panel, cx }: { plugin: PluginSummary; panel: Panel; cx: SidebarContext }) {
  const key = `key.panel.${panel.id}.folded`;
  const [folded, setFolded] = useState(() => { try { return localStorage.getItem(key) === "true"; } catch { return false; } });
  const fold = () => {
    setFolded(!folded);
    try { localStorage.setItem(key, String(!folded)); } catch { /* private mode */ }
  };
  return (
    <section className="kx-kit-sidebar" data-plugin={plugin.id} aria-label={panel.title}>
      <button type="button" className="kx-kit-sidebar-title" aria-expanded={!folded} onClick={fold}>
        <Icon name={folded ? "chevronRight" : "chevronDown"} size={12} />
        <span>{panel.title}</span>
      </button>
      {!folded && (
        <div className="kx-kit-sidebar-body">
          <PanelBody plugin={plugin} panel={panel} workspaceId={cx.workspaceId} props={panelProps({ workspaceId: cx.workspaceId ?? "", selection: [], content: cx.content }, "sidebar")} />
        </div>
      )}
    </section>
  );
}

/** A column type's editor: the plugin's surface commits the cell's new value. */
function ColumnEditor({ plugin, render, cx, commit, cancel }: { plugin: PluginSummary; render: string; cx: ColumnCellContext; commit(value: unknown): void; cancel(): void }) {
  return (
    <div className="kx-kit-column-editor" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); cancel(); } }}>
      <PluginSurface pluginId={plugin.id} pluginName={plugin.name} render={render} props={columnProps(cx)} {...itemHost(plugin, cx.workspaceId)}
        onValue={(value, done) => { if (done) commit(value); }} />
    </div>
  );
}
const columnProps = (cx: ColumnCellContext): Json => ({ workspaceId: cx.workspaceId, databaseId: cx.databaseId, rowId: cx.rowId, columnId: cx.columnId, value: (cx.value ?? null) as Json });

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

/** A `text/selection` entry's params: its own args and the selection's context. */
export const textMenuParams = (item: MenuItem, cx: TextSelectionContext): Record<string, unknown> => ({
  ...(item.args && typeof item.args === "object" && !Array.isArray(item.args) ? item.args : {}),
  ...(cx.workspaceId ? { workspaceId: cx.workspaceId } : {}),
  text: cx.text,
  surface: cx.surface,
  ...(cx.sourceId ? { sourceId: cx.sourceId } : {}),
  ...(cx.page !== undefined ? { page: cx.page } : {}),
  ...(cx.anchor !== undefined ? { anchor: cx.anchor } : {}),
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
        {section.ui.kind === "tree" ? <PluginSurface pluginId={plugin.id} pluginName={plugin.name} render={section.ui.render} props={inspectorProps(cx)} {...itemHost(plugin, cx.workspaceId)} /> : section.ui.kind === "webview" ? <PluginWebview pluginId={plugin.id} entry={section.ui.entry} /> : null}
      </section>
    )));
  }
  for (const panel of c.panels ?? []) {
    const placed = { ...panel, icon: icon(panel.icon, "puzzle") };
    if (panel.location === "sidebar") {
      // A section among the sidebar's; its heading folds it.
      add(() => contributeSidebarSection(plugin.id, { id: panel.id, title: panel.title, icon: placed.icon, order: 800, ...(panel.when ? { when: panel.when } : {}) }, {
        render: (cx) => <SidebarPanel plugin={plugin} panel={panel} cx={cx} />,
      }));
      continue;
    }
    // The agent-sidebar edge (docked by the layout), the drawer across the bottom of the
    // content, or stacked in the inspector (contributions/panels.tsx).
    add(() => contributePanel(plugin.id, placed, {
      width: PANEL_WIDTH,
      render: (cx) => (
        <div className="kx-kit-panel" data-plugin={plugin.id} data-location={panel.location}>
          <header>
            <h3>{panel.title}</h3>
            <button type="button" className="kx-icon-button" aria-label={`Hide ${panel.title}`} onClick={cx.close}><Icon name="close" size={12} /></button>
          </header>
          <PanelBody plugin={plugin} panel={panel} workspaceId={cx.workspaceId} props={panelProps(cx, panel.location)} />
        </div>
      ),
    }));
    add(() => contributeMenu<PaletteContext>(plugin.id, { menu: "palette", action: `${plugin.id}.panel.${panel.id}`, title: `Show ${panel.title}`, icon: panel.icon }, {
      label: (cx) => `${cx.panelOpen(panel.id) ? "Hide" : "Show"} ${panel.title}`,
      keywords: `${plugin.name} plugin panel ${panel.location}`,
      run: (cx) => cx.togglePanel(panel.id),
    }));
  }
  for (const view of c.views ?? []) {
    add(() => contributeView<Record<string, unknown>>(plugin.id, view, (cx) => (
      <div className="kx-kit-view" data-plugin={plugin.id}>
        {view.ui.kind === "tree" ? <PluginSurface fill pluginId={plugin.id} pluginName={plugin.name} render={view.ui.render} props={{ workspaceId: cx.workspaceId, spec: JSON.parse(JSON.stringify(cx.spec ?? {})) as Json }} {...itemHost(plugin, cx.workspaceId)} /> : view.ui.kind === "webview" ? <PluginWebview pluginId={plugin.id} entry={view.ui.entry} /> : null}
      </div>
    )));
    // Its opener: a row in the sidebar and an entry in the palette open it in a tab.
    const open = (workspaceId: string | undefined) => workspaceId && void shellUi.openContent({ section: view.id, workspaceId }).catch((error: unknown) => toast(`${plugin.name}: ${String(error)}`));
    add(() => contributeSidebarItem(plugin.id, { id: `view.${view.id}`, title: view.title, icon: icon(view.icon, "puzzle"), order: 790, when: "workspace.open" }, {
      current: (cx) => cx.content?.section === view.id,
      open: (cx) => open(cx.workspaceId),
      hint: `Open ${view.title} (${plugin.name})`,
    }));
    add(() => contributeMenu<PaletteContext>(plugin.id, { menu: "palette", action: `${plugin.id}.view.${view.id}`, title: `Open ${view.title}`, icon: view.icon, when: "workspace.open" }, {
      keywords: `${plugin.name} plugin view`,
      run: (cx) => open(cx.workspaceId),
    }));
  }
  // S12: what it offers to pin to the sidebar or the bottom bar.
  for (const quick of c.quickActions ?? []) add(() => contributeQuickAction(plugin.id, { ...quick, icon: icon(quick.icon, "puzzle") }));
  for (const type of c.columnTypes ?? []) {
    // Cells and editors in the databases' table, drawn by the plugin (contributions/column-types.ts).
    const cell = type.cell?.kind === "tree" ? type.cell.render : undefined;
    const editor = type.editor?.kind === "tree" ? type.editor.render : undefined;
    if (!cell) continue;
    add(() => contributeColumnType(plugin.id, { plugin: plugin.id, id: type.id, title: type.title, icon: icon(type.icon, "puzzle"), value: type.value, ...(type.sortKey ? { sortPath: type.sortKey } : {}) }, {
      cell: (cx) => <PluginSurface pluginId={plugin.id} pluginName={plugin.name} render={cell} props={columnProps(cx)} {...itemHost(plugin, cx.workspaceId)} />,
      ...(editor ? { editor: (cx) => <ColumnEditor plugin={plugin} render={editor} cx={cx} commit={cx.commit} cancel={cx.cancel} /> } : {}),
    }));
  }
  for (const item of c.menus ?? []) {
    if (item.menu === "text/selection") {
      // A selection in any reader or editor: the plugin gets the text and where it is.
      add(() => contributeMenu<TextSelectionContext>(plugin.id, { ...item, group: "plugins", icon: icon(item.icon, "puzzle") }, {
        shortcut: false,
        run: async (cx) => {
          const reply = await pluginUiBridge()!.menu(plugin.id, item.action, textMenuParams(item, cx));
          if (!reply.ok) toast(`${plugin.name}: ${reply.error?.message ?? "the action failed"}`);
        },
      }));
      continue;
    }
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
  // Key's sheet for plugins' destructive and sealed calls (WASM plugins' too).
  contributeHost("org.key.shell", { id: "plugin-confirm", slot: "app.end", order: 1000 }, { render: () => <PluginConfirmHost /> });
  const plugins = (await bridge.plugins().catch(() => [])) as PluginSummary[];
  for (const plugin of Array.isArray(plugins) ? plugins : []) contributePlugin(plugin);
}
