// The shell's composition as the kernel gives it (crates/key-plugin-api layout.rs,
// `themes.active` → `layout`): where each region sits and how tabs are drawn. The kernel keeps
// and checks the choice; this file mirrors the types, checks a renderer's request before it
// reaches the kernel, and derives what both main and the renderer need to agree on: the order
// of the window's columns and the content's chrome in pixels.

import { checkBarChoice, type BarChoice, type WorkspaceBars } from "./bars";

export type SidebarPlace = "left" | "right" | "hidden";
export type TabsPlace = "top" | "side";
export type ActivityPlace = "left" | "right" | "off";
export type TabStyle = "attached" | "floating" | "compact";
export type Side = "left" | "right";
export type PanelDock = "left" | "right" | "bottom";
export type TitleBar = "compact" | "regular";
export type Inset = "none" | "small" | "medium" | "large";
export type Rounding = "none" | "small" | "medium" | "large";

export interface ShellLayout {
  sidebar: SidebarPlace;
  tabs: TabsPlace;
  narrowTabs: boolean;
  activityBar: ActivityPlace;
  tabStyle: TabStyle;
  inspector: Side;
  panels: PanelDock;
  statusBar: boolean;
  titleBar: TitleBar;
  inset: Inset;
  rounding: Rounding;
}
export type LayoutPatch = Partial<ShellLayout>;

/** Every option and the values it allows (the kernel refuses anything else). */
export const LAYOUT_OPTIONS: { [K in keyof ShellLayout]: readonly ShellLayout[K][] } = {
  sidebar: ["left", "right", "hidden"],
  tabs: ["top", "side"],
  narrowTabs: [false, true],
  activityBar: ["left", "right", "off"],
  tabStyle: ["attached", "floating", "compact"],
  inspector: ["left", "right"],
  panels: ["left", "right", "bottom"],
  statusBar: [true, false],
  titleBar: ["regular", "compact"],
  inset: ["none", "small", "medium", "large"],
  rounding: ["none", "small", "medium", "large"],
};

/** Key's classic arrangement (the kernel's `ShellLayout::CLASSIC`). */
export const CLASSIC_LAYOUT: ShellLayout = {
  sidebar: "left",
  tabs: "top",
  narrowTabs: false,
  activityBar: "off",
  tabStyle: "attached",
  inspector: "right",
  panels: "right",
  statusBar: true,
  titleBar: "regular",
  inset: "none",
  rounding: "none",
};

/** The activity bar's order and hidden items (`<pluginId>/<itemId>`). */
export interface ActivityChoice { order?: string[]; hidden?: string[] }

/** What `themes.active` says of the layout. */
export interface ActiveLayout {
  preset: string;
  name: string;
  /** No preset chosen: the mode's suggestion, else Classic. */
  automatic: boolean;
  suggested?: string | null;
  modified: boolean;
  overrides: LayoutPatch;
  layout: ShellLayout;
  activity: ActivityChoice;
  /** S12: the bars, app-wide and per workspace (shared/bars.ts). */
  sidebar?: BarChoice;
  bottomBar?: BarChoice;
  workspaces?: Record<string, WorkspaceBars>;
  problem?: string | null;
}

/** A preset as Settings lists it. */
export interface LayoutPresetEntry { id: string; name: string; description: string; plugin?: string; layout: ShellLayout }

/** The layout part of `themes.choose`. */
export interface LayoutChoice {
  preset?: string | null; set?: LayoutPatch; reset?: boolean; activity?: ActivityChoice;
  /** S12: the bars; with `workspace`, that workspace's own. `forgetWorkspace` drops them. */
  sidebar?: BarChoice; bottomBar?: BarChoice; workspace?: string; forgetWorkspace?: boolean;
}

export const KEY_LAYOUT: ActiveLayout = { preset: "classic", name: "Classic", automatic: true, modified: false, overrides: {}, layout: CLASSIC_LAYOUT, activity: {} };

const PRESET_ID = /^([a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+\/)?[a-z0-9-]{1,32}$/;
const ACTIVITY_ID = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+\/[a-z0-9-]{1,32}$/;

/** A patch with only known options and allowed values, or the reason it is not. */
export function checkLayoutPatch(input: unknown): LayoutPatch {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw Error("A layout is a set of options");
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    const allowed = (LAYOUT_OPTIONS as Record<string, readonly unknown[]>)[key];
    if (!allowed) throw Error(`${key} is not a layout option`);
    if (!allowed.includes(value)) throw Error(`${key} is ${allowed.join(", ")}`);
    out[key] = value;
  }
  return out as LayoutPatch;
}

/** Checks the layout part of a renderer's `themes.choose` (the kernel checks it again). */
export function checkLayoutChoice(input: unknown): LayoutChoice {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw Error("Choose a layout, options or the activity bar");
  const value = input as Record<string, unknown>;
  const out: LayoutChoice = {};
  for (const key of Object.keys(value)) if (!["preset", "set", "reset", "activity", "sidebar", "bottomBar", "workspace", "forgetWorkspace"].includes(key)) throw Error(`${key} is not part of a layout choice`);
  if ("preset" in value) {
    if (value.preset !== null && (typeof value.preset !== "string" || !PRESET_ID.test(value.preset))) throw Error("Not a layout id");
    out.preset = value.preset as string | null;
  }
  if ("set" in value) out.set = checkLayoutPatch(value.set);
  if ("reset" in value) {
    if (typeof value.reset !== "boolean") throw Error("reset is true or false");
    out.reset = value.reset;
  }
  if ("activity" in value) {
    const a = value.activity as Record<string, unknown> | null;
    if (!a || typeof a !== "object") throw Error("The activity bar is an order and hidden items");
    const list = (v: unknown) => {
      if (v === undefined) return undefined;
      if (!Array.isArray(v) || v.length > 64 || !v.every((id) => typeof id === "string" && ACTIVITY_ID.test(id))) throw Error("Activity items are <pluginId>/<itemId>");
      return v as string[];
    };
    out.activity = { ...(a.order !== undefined ? { order: list(a.order) } : {}), ...(a.hidden !== undefined ? { hidden: list(a.hidden) } : {}) };
  }
  if ("sidebar" in value) out.sidebar = checkBarChoice(value.sidebar);
  if ("bottomBar" in value) out.bottomBar = checkBarChoice(value.bottomBar);
  if ("workspace" in value) {
    if (typeof value.workspace !== "string" || !value.workspace || value.workspace.length > 128) throw Error("Name the workspace whose bars these are");
    out.workspace = value.workspace;
  }
  if ("forgetWorkspace" in value) {
    if (typeof value.forgetWorkspace !== "boolean") throw Error("forgetWorkspace is true or false");
    if (value.forgetWorkspace && !out.workspace) throw Error("forgetWorkspace names a workspace");
    out.forgetWorkspace = value.forgetWorkspace;
  }
  return out;
}

/** A layout from untrusted data: every option allowed, else Classic's. */
export function normalLayout(input: unknown): ShellLayout {
  const value = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const out = { ...CLASSIC_LAYOUT } as Record<string, unknown>;
  for (const [key, allowed] of Object.entries(LAYOUT_OPTIONS)) if ((allowed as readonly unknown[]).includes(value[key])) out[key] = value[key];
  return out as unknown as ShellLayout;
}

// ── Geometry both processes share ───────────────────────────────────────────────────────

/** The window's columns, left to right; the DOM follows this order, so focus does too. */
export type Column = "activity" | "sidebar" | "tabs" | "main";

export function columns(layout: ShellLayout): Column[] {
  const left: Column[] = [],
    right: Column[] = [];
  if (layout.activityBar === "left") left.push("activity");
  if (layout.activityBar === "right") right.unshift("activity");
  // Vertical tabs sit beside the sidebar, nearer the content; with no sidebar, on the left.
  const tabsSide = layout.tabs === "side" ? (layout.sidebar === "right" ? "right" : "left") : undefined;
  if (layout.sidebar === "left") left.push("sidebar");
  if (layout.sidebar === "right") right.unshift("sidebar");
  if (tabsSide === "left") left.push("tabs");
  if (tabsSide === "right") right.unshift("tabs");
  return [...left, "main", ...right];
}

/** The title band's height: each group's strip, or its header under vertical tabs. */
export const TITLE_BAR_HEIGHT: Record<TitleBar, number> = { regular: 40, compact: 32 };
/** The activity bar's width, and vertical tabs' widths open and narrow. */
export const ACTIVITY_BAR_WIDTH = 48;
export const SIDE_TABS_WIDTH = 220;
export const SIDE_TABS_NARROW = 52;
/** Where the window's traffic lights end, so the leftmost title band keeps clear of them. */
export const TRAFFIC_LIGHTS_END = 84;
/** Spacing and radius steps in points (native.css `--kx-space-*`, `--kx-radius-*`). */
const INSET_PX: Record<Inset, number> = { none: 0, small: 4, medium: 8, large: 12 };
const ROUNDING_PX: Record<Rounding, number> = { none: 0, small: 6, medium: 8, large: 12 };

/** How each group's content sits inside its rectangle: below a strip of `strip` points, inset
 *  by `inset` on its sides and bottom, with corners of `radius`. Main gives native views the
 *  same body rectangle and radius. */
export interface GroupChrome { strip: number; inset: number; radius: number }

export function groupChrome(layout: ShellLayout): GroupChrome {
  // Floating tabs always float on a card: at least the smallest inset and rounding.
  const floating = layout.tabStyle === "floating";
  const inset = INSET_PX[floating && layout.inset === "none" ? "small" : layout.inset];
  const radius = inset ? ROUNDING_PX[floating && layout.rounding === "none" ? "medium" : layout.rounding] : 0;
  return { strip: TITLE_BAR_HEIGHT[layout.titleBar], inset, radius };
}

export const CLASSIC_CHROME: GroupChrome = groupChrome(CLASSIC_LAYOUT);
