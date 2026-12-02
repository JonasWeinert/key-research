// The ribbon as data: tabs → groups → controls, each control naming the engine command it runs.
// Each editor describes its tabs (docx-ui's and pptx-ui's `ribbon/tabs/*`) and hands them to the
// ribbon as a `RibbonSpec` (`EditorRegistry.ribbon`); `controls.tsx` draws them. Keeping the layout declarative
// lets the keytips, the command search, the state refresh and the tests walk it.
import type { ComponentType } from "react";
import type { IconName } from "../icons";
import type { EditorController, EditorSnapshot } from "../state/editor";

/** How a button shows: icon above a label (large), icon and label in a row (small), icon only. */
export type ButtonSize = "large" | "small" | "icon";

/** A value read from the editor's state (checked, current value, enabled…). */
export type Read<T> = (s: EditorSnapshot, editor: EditorController) => T;

interface Common {
  /** Engine (or `ui.*`) command id. */
  cmd?: string;
  /** The engine command this control stands for when `cmd` opens its dialog (`ui.dialog`):
   * its state, label, icon and keytip apply, and the command search finds it. */
  about?: string;
  params?: unknown;
  /** Label; defaults to the command's own label. `\n` breaks a large button's label. */
  label?: string;
  icon?: IconName;
  /** Tooltip body (the label and shortcut are added). */
  tip?: string;
  /** Fixed keytip (otherwise assigned from the label). */
  keytip?: string;
  size?: ButtonSize;
  /** Shown only when this holds. */
  when?: Read<boolean>;
  /** Overrides the command's enabled state. */
  enabled?: Read<boolean>;
}

export interface ButtonControl extends Common {
  type: "button";
  /** Pressed look (toggles): defaults to the command state's `checked`. */
  checked?: Read<boolean | null | undefined>;
  /** Treat as a toggle (pressed look from the command state). */
  toggle?: boolean;
  /** Double-click runs this instead (Format Painter's sticky mode). */
  doubleParams?: unknown;
}

/** Button whose main part runs `cmd`; its arrow opens `menu`. */
export interface SplitControl extends Common {
  type: "split";
  menu: MenuSpec;
  checked?: Read<boolean | null | undefined>;
  toggle?: boolean;
  /** A colour bar under the icon (font colour, highlight). */
  bar?: Read<string | null>;
}

/** Button that only opens a menu (greyed while `cmd`, when given, cannot run). */
export interface MenuControl extends Common {
  type: "menu";
  menu: MenuSpec;
  /** Wider popover for galleries. */
  wide?: boolean;
}

/** Colour split button: the main part applies the last colour, the arrow opens the palette. */
export interface ColorControl extends Common {
  type: "color";
  cmd: string;
  /** Builds the params for a colour (`#RRGGBB`, `"auto"` or null for none). */
  apply: (color: string | null) => unknown;
  /** "Automatic" entry label (font colour), or "No Color" (fills). */
  autoLabel?: string;
  noneLabel?: string;
  /** Initial colour of the bar. */
  initial: string;
  /** Highlight's fixed palette instead of the theme palette. */
  palette?: "theme" | "highlight";
  /** Extra menu rows after the palette (Gradient, Weight…). */
  extra?: MenuSpec;
  /** Remember key for the last colour. */
  remember: string;
  /** The selection's colour (`#RRGGBB`, `auto`, a highlight id; null when it is mixed or has
   *  none): the palette marks it. Without it the palette marks the last colour picked. The bar
   *  keeps showing the colour the button applies. */
  current?: Read<string | null>;
}

/** The kit's own galleries (`galleries.tsx`). */
export type BuiltInGallery =
  | "styles" | "styleSets" | "tableStyles" | "bullets" | "numbering" | "multilevel" | "themes" | "themeColors" | "themeFonts"
  | "pictureStyles" | "shapes" | "wordArt" | "equations" | "pens" | "smartArtLayouts" | "chartTypes";
/** A built-in gallery, or one an editor registers (`registerGallery`: PowerPoint's transitions, layouts…). */
export type GalleryKind = BuiltInGallery | (string & {});

/** Gallery shown in the ribbon (styles, table styles, style sets) with a "more" button that drops it down. */
export interface GalleryControl extends Common {
  type: "gallery";
  gallery: GalleryKind;
  /** Rows shown inline, and the tile width in px. */
  rows?: number;
  tileWidth?: number;
  /** Menu rows under the dropped-down gallery. */
  footer?: MenuSpec;
}

/** Font name / size combo boxes. */
export interface ComboControl extends Common {
  type: "font" | "fontSize";
  /** The command's params for a value (default `{name}` for fonts, `{size}` for sizes). */
  apply?: (value: string) => unknown;
}

/** A labelled number field (indents, spacing, cell size, picture size). */
export interface NumberControl extends Common {
  type: "number";
  cmd: string;
  /** Builds the params for a value in points. */
  apply: (pt: number) => unknown;
  value: Read<number | null>;
  /** "pt", "cm", "in"… shown after the value; values are points. */
  unit?: "pt" | "length";
  step?: number;
  min?: number;
  max?: number;
  width?: number;
}

/** Check box (Table Style Options, View › Show). */
export interface CheckControl extends Common {
  type: "check";
  checked: Read<boolean>;
  /** Params for the new state. */
  apply: (on: boolean) => unknown;
}

/** Anything else, drawn by a component. */
export interface CustomControl extends Common {
  type: "custom";
  component: ComponentType<{ editor: EditorController; compact: boolean }>;
}

/** Small controls side by side (B I U …). */
export interface RowControl {
  type: "row";
  items: Control[];
  when?: Read<boolean>;
}

/** Up to three rows stacked (the small-button columns of Word's groups). */
export interface StackControl {
  type: "stack";
  items: Control[];
  when?: Read<boolean>;
}

export interface SeparatorControl {
  type: "separator";
}

export type Control =
  | ButtonControl | SplitControl | MenuControl | ColorControl | GalleryControl | ComboControl | NumberControl | CheckControl | CustomControl
  | RowControl | StackControl | SeparatorControl;

// ── menus ─────────────────────────────────────────────────────────────
export interface CommandItem {
  kind?: "command";
  cmd: string;
  params?: unknown;
  label?: string;
  icon?: IconName;
  /** A sample drawn instead of (or beside) the label: underline styles, borders, weights. */
  sample?: ComponentType;
  checked?: Read<boolean | null | undefined>;
  /** Shortcut hint (defaults to the command's). */
  shortcut?: string;
  /** Live preview on hover via `cmd.preview`. */
  preview?: boolean;
  tip?: string;
  enabled?: Read<boolean>;
  when?: Read<boolean>;
  /** The engine command this row stands for when `cmd` opens its dialog. */
  about?: string;
  /** Runs this instead of the command (UI-only rows: QAT choices, ribbon settings). */
  action?: (editor: EditorController) => void;
}
export interface SeparatorItem {
  kind: "separator";
}
export interface HeadingItem {
  kind: "heading";
  label: string;
}
export interface SubmenuItem {
  kind: "submenu";
  label: string;
  icon?: IconName;
  items: MenuSpec;
  when?: Read<boolean>;
}
/** A grid of tiles (bullets, numbering, shapes, colours…). */
export interface GridItem {
  kind: "gallery";
  gallery: GalleryKind | "custom";
  label?: string;
}
/** A component drawn in the menu (colour palette, table grid picker…). */
export interface ComponentItem {
  kind: "component";
  component: ComponentType<{ editor: EditorController; close: () => void }>;
}
export type MenuItem = CommandItem | SeparatorItem | HeadingItem | SubmenuItem | GridItem | ComponentItem;
/** Static rows, rows built from the state when opened, or rows loaded from the host. */
export type MenuSpec = MenuItem[] | ((s: EditorSnapshot, editor: EditorController) => MenuItem[] | Promise<MenuItem[]>);

// ── groups and tabs ───────────────────────────────────────────────────
export interface GroupDef {
  id: string;
  title: string;
  icon: IconName;
  /** Dialog launcher in the group's corner. */
  launcher?: { cmd: string; params?: unknown; tip?: string };
  controls: Control[];
  when?: Read<boolean>;
  /** Higher keeps its full size longer as the window narrows (default 0). */
  priority?: number;
}

export interface TabDef {
  /** As in command locations ("Home", "Table Layout"). */
  name: string;
  /** Shown label, when it differs (contextual tabs keep Word's names). */
  label?: string;
  keytip: string;
  /** Contextual tab: shown for a selection, with an accent label. */
  contextual?: string;
  groups: GroupDef[];
  /** The compact strip's section selector shows it (default: the first group's icon). */
  icon?: IconName;
  /** The compact strip's controls for this tab, most important first within each group (see
   *  `CompactRef`); without it the strip takes the first controls of the tab's groups. */
  compact?: CompactRef[];
  /** The tab as more than one compact section (Word's Home: Format and Paragraph); each selects
   *  this tab in the full ribbon. */
  sections?: CompactSectionDef[];
}

// ── the compact strip ─────────────────────────────────────────────────
/**
 * One entry of the compact strip: a command id that a control of the tab runs (its `cmd` or
 * `about`; the first such control), `group:<id>` for a group as one dropdown (built-in or
 * contributed: the citations' `group:key-citations`), `|` between runs, or an object to show
 * the control's label (`label: true`), to give a control of its own, or to rank it apart from
 * its group (`priority`: as a group's, higher stays longer as the strip narrows; default the
 * group's). References that find nothing are left out, so a list may name controls that are
 * only sometimes there.
 */
export type CompactRef = string | { ref: string; label?: boolean; priority?: number } | { control: Control; label?: boolean; priority?: number };

/** A section of the compact strip (`TabDef.sections`). */
export interface CompactSectionDef {
  id: string;
  label: string;
  icon: IconName;
  /** Keytip in the section menu (default the tab's). */
  keytip?: string;
  items: CompactRef[];
  /** The groups its "More" palette shows (default every group of the tab). */
  groups?: string[];
}

/** How the ribbon shows: the slim compact strip or the full ribbon. */
export type RibbonMode = "compact" | "full";

// ── helpers for the tab files ─────────────────────────────────────────
/** `about` records the named command when the options run another (a `ui.dialog` for it). */
const about = (cmd: string, o: { cmd?: string; about?: string }) => (o.cmd && o.cmd !== cmd && !o.about ? { about: cmd } : {});
export const btn = (cmd: string, o: Partial<ButtonControl> = {}): ButtonControl => ({ type: "button", cmd, ...about(cmd, o), ...o });
export const big = (cmd: string, o: Partial<ButtonControl> = {}): ButtonControl => ({ type: "button", cmd, size: "large", ...about(cmd, o), ...o });
export const small = (cmd: string, o: Partial<ButtonControl> = {}): ButtonControl => ({ type: "button", cmd, size: "small", ...about(cmd, o), ...o });
export const ico = (cmd: string, o: Partial<ButtonControl> = {}): ButtonControl => ({ type: "button", cmd, size: "icon", ...about(cmd, o), ...o });
export const toggle = (cmd: string, o: Partial<ButtonControl> = {}): ButtonControl => ({ type: "button", cmd, size: "icon", toggle: true, ...about(cmd, o), ...o });
export const split = (cmd: string, menu: MenuSpec, o: Partial<SplitControl> = {}): SplitControl => ({ type: "split", cmd, menu, ...about(cmd, o), ...o });
export const menu = (label: string, menu: MenuSpec, o: Partial<MenuControl> = {}): MenuControl => ({ type: "menu", label, menu, ...o });
export const row = (...items: Control[]): RowControl => ({ type: "row", items });
export const stack = (...items: Control[]): StackControl => ({ type: "stack", items });
export const item = (cmd: string, label?: string, params?: unknown, o: Partial<CommandItem> = {}): CommandItem => ({ cmd, label, params, ...(o.cmd && o.cmd !== cmd ? { about: cmd } : {}), ...o });
export const sep: SeparatorItem = { kind: "separator" };
export const heading = (label: string): HeadingItem => ({ kind: "heading", label });
export const sub = (label: string, items: MenuSpec, o: Partial<SubmenuItem> = {}): SubmenuItem => ({ kind: "submenu", label, items, ...o });
export const dialog = (name: string, label: string, extra: Record<string, unknown> = {}, o: Partial<CommandItem> = {}): CommandItem =>
  ({ cmd: "ui.dialog", params: { name, ...extra }, label, ...o });
/** A row for an engine command whose dialog collects its parameters. */
export const dialogFor = (cmd: string, name: string, label: string, extra: Record<string, unknown> = {}, o: Partial<CommandItem> = {}): CommandItem =>
  ({ cmd: "ui.dialog", params: { name, ...extra }, label, about: cmd, ...o });
/** Checked when the command's current value equals `v`. */
export const valueIs = (cmd: string, v: unknown): Read<boolean> => (s) => s.commands[cmd]?.value === v;
export const checkedOf = (cmd: string): Read<boolean> => (s) => !!s.commands[cmd]?.checked;
export const extra = <T>(s: EditorSnapshot, key: string): T | undefined => s.format.extra?.[key] as T | undefined;

/** Every command id a tab's controls and static menus name (for `cmd.states`). */
export function commandIds(tab: TabDef): string[] {
  const out = new Set<string>();
  const items = (spec: MenuSpec | undefined) => {
    if (!Array.isArray(spec)) return;
    for (const m of spec) {
      if (!m.kind || m.kind === "command") {
        const c = m as CommandItem;
        for (const id of [c.cmd, c.about]) if (id && !id.startsWith("ui.")) out.add(id);
      } else if (m.kind === "submenu") items(m.items);
    }
  };
  const walk = (c: Control) => {
    if (c.type === "row" || c.type === "stack") return c.items.forEach(walk);
    if (c.type === "separator") return;
    for (const id of [c.cmd, c.about]) if (id && !id.startsWith("ui.")) out.add(id);
    if (c.type === "split" || c.type === "menu") items(c.menu);
    if (c.type === "gallery") items(c.footer);
  };
  for (const g of tab.groups) {
    g.controls.forEach(walk);
    if (g.launcher && !g.launcher.cmd.startsWith("ui.")) out.add(g.launcher.cmd);
  }
  return [...out];
}

// ── the editor's ribbon ───────────────────────────────────────────────
/** What an editor kind gives the kit's ribbon (`EditorRegistry.ribbon`): its tabs and how the
 *  selection brings up contextual ones, its Quick Access Toolbar and the buttons at the strip's end. */
export interface RibbonSpec {
  /** Every tab, built-in and contextual (command search, keytips, `findCommand`). */
  allTabs: TabDef[];
  /** Contexts of the selection (`picture`, `table`…) that contextual tabs are shown for. */
  activeContexts(s: EditorSnapshot): Set<string>;
  /** Tabs to show for this state. */
  visibleTabs(s: EditorSnapshot): { tabs: TabDef[]; contextual: TabDef[] };
  /** The tab a contextual one jumps to when it appears; null keeps the current tab. */
  autoSelect(prev: Set<string>, next: Set<string>): string | null;
  /** Anything else `visibleTabs` reads (compared as a string; Word's Developer tab). */
  tabsKey?(s: EditorSnapshot): string;
  /** Contextual tabs shown before the built-in ones (Word's Outlining). */
  leading?: string[];
  /** The tab shown first (default "Home"). */
  defaultTab?: string;
  /** Quick Access Toolbar: shown at first, and offered in its menu. */
  qat: { defaults: string[]; choices: [string, string][] };
  /** Remembered choices (tab, QAT, collapsed) are kept under this name (default "key-docx"). */
  storage?: string;
  /** A File tab opening `ui.backstage` (default true; never when the host manages files). */
  fileTab?: boolean;
  /** The engine keeps a customized ribbon (`query ribbonLayout`; default true: Word's). */
  engineLayout?: boolean;
  /** Buttons after the command search at the strip's end (Comments, Share…). */
  StripEnd?: ComponentType<{ editor: EditorController }>;
  /** The mode a new user sees (default "compact"); the user's choice is remembered per editor kind. */
  defaultMode?: RibbonMode;
  /** Bumped to draw the shown tab's body again (Word: References learns the document has Word citations). */
  useTabVersion?(editor: EditorController, tab: TabDef): number;
}
