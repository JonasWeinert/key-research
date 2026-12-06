// S9: the menu bar's contributed menus. Manifests declare `contributes.menus` entries with
// `menu: "menubar/<menu>"` (a group, an order, a when-condition) naming a command; the window's
// renderer resolves them against its command registry and the focused context (a plugin that
// is off has no commands, so its entries and menus go) and sends main the result, which
// main/menubar draws. Insert, Format and Table come from the editor in front: its commands
// (registerEditorCommands), sorted by where its own toolbar or ribbon keeps them.
import type { MenuItem } from "@key/plugin-api";
import { activeEditorKind, type CommandContext, type CommandRegistry } from "../commands/registry";
import { accepts } from "./when";
import { pluginManifests, type PluginManifest } from "./plugin-manifests";
import { isPluginEnabled } from "./lifecycle";

/** The menu bar's menus, in their order on the bar. The shell owns File, Edit, View, Go, Window
 *  and Help; the rest belong to plugins and to the editor in front, and show only with entries. */
export const MENUBAR_MENUS = ["file", "edit", "view", "go", "library", "source", "annotate", "cite", "insert", "format", "table", "tools", "window", "help"] as const;
export type MenubarMenu = (typeof MENUBAR_MENUS)[number];

/** One entry main draws: a command, its title and state in the focused context. */
export interface MenubarEntry {
  menu: MenubarMenu;
  /** Entries of one group sit together, groups between separators. */
  group: string;
  /** An editor's entries nest in a submenu per toolbar group ("Font", "Paragraph"). */
  submenu?: string;
  order: number;
  command: string;
  title: string;
  enabled: boolean;
  /** The command works only in a view, editor or surface: its keys stay with that view (the
   *  menu shows them without taking them), so they never fire in the wrong place. */
  scoped?: boolean;
}

interface Declared { owner: string; menu: MenubarMenu; group: string; order: number; command: string; title?: string; when?: string | null }

const isMenubar = (menu: string): menu is `menubar/${MenubarMenu}` => menu.startsWith("menubar/") && (MENUBAR_MENUS as readonly string[]).includes(menu.slice(8));

/** The menu-bar entries every manifest declares (whether its plugin is on or not). */
export function declaredMenubar(manifests: readonly PluginManifest[] = pluginManifests): Declared[] {
  return manifests.flatMap((m) =>
    ((m.contributes?.menus ?? []) as MenuItem[])
      .filter((item) => isMenubar(item.menu))
      .map((item) => ({ owner: m.id, menu: item.menu.slice(8) as MenubarMenu, group: item.group ?? "", order: item.order ?? 0, command: item.action, title: item.title ?? undefined, when: item.when })),
  );
}

/** Which ribbon or toolbar tab of an editor's commands goes in which menu. */
const EDITOR_MENU: Record<string, MenubarMenu> = {
  Insert: "insert", Home: "format", Format: "format", Design: "format", Layout: "format",
  "Table Design": "table", "Table Layout": "table", Table: "table",
  // The note editor's slash-menu groups insert blocks.
  "Basic blocks": "insert", Lists: "insert", Media: "insert", Research: "insert",
};

/** The editor in front's commands as Insert, Format and Table entries. */
export function editorMenubar(registry: CommandRegistry, context: CommandContext): MenubarEntry[] {
  const editor = activeEditorKind();
  if (!editor) return [];
  return registry.list().flatMap((spec): MenubarEntry[] => {
    if (spec.when?.editor !== editor) return [];
    // "Document · Home › Font › Bold", "Note · Format".
    const where = spec.category.split(" · ").slice(1).join(" · ");
    const [tab, group] = where.split("›").map((p) => p.trim());
    const menu = EDITOR_MENU[tab] ?? (/\btable\b/i.test(tab) ? "table" : undefined);
    if (!menu) return [];
    return [{ menu, group: "editor", ...(group ? { submenu: group } : {}), order: 0, command: spec.id, title: spec.title, enabled: registry.available(spec.id, context), scoped: true }];
  });
}

/** Everything the plugins' menus show now: entries whose plugin is on, whose command is
 *  registered and whose when-condition holds, enabled when the command is available. */
export function menubarEntries(registry: CommandRegistry, context: CommandContext, declared: readonly Declared[] = declaredMenubar(), enabled: (id: string) => boolean = isPluginEnabled): MenubarEntry[] {
  const out: MenubarEntry[] = [];
  const seen = new Set<string>();
  for (const d of declared) {
    const spec = registry.get(d.command);
    if (!spec || !enabled(d.owner) || !accepts(d.when, context) || seen.has(`${d.menu} ${d.command}`)) continue;
    seen.add(`${d.menu} ${d.command}`);
    out.push({ menu: d.menu, group: d.group, order: d.order, command: d.command, title: d.title ?? spec.title, enabled: registry.available(d.command, context), ...(spec.when && Object.keys(spec.when).length ? { scoped: true } : {}) });
  }
  return [...out, ...editorMenubar(registry, context)];
}

/** Keeps main's menu bar current: sends the entries when commands, plugins, focus or the
 *  selection change (batched to one send per frame, and only when something differs). */
export function installMenubarSync(registry: CommandRegistry, context: () => CommandContext, send: (entries: MenubarEntry[]) => void, subscribe: ((listener: () => void) => () => void)[] = []): () => void {
  let last = "", frame = 0;
  const update = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const entries = menubarEntries(registry, context());
      const text = JSON.stringify(entries);
      if (text === last) return;
      last = text;
      send(entries);
    });
  };
  const offs = [registry.subscribe(update), ...subscribe.map((s) => s(update))];
  for (const type of ["focusin", "pointerup", "keyup", "selectionchange"]) document.addEventListener(type, update, true);
  update();
  return () => {
    cancelAnimationFrame(frame);
    offs.forEach((off) => off());
    for (const type of ["focusin", "pointerup", "keyup", "selectionchange"]) document.removeEventListener(type, update, true);
  };
}
