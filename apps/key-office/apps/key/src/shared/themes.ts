/** Themes as the kernel gives them (crates/key-kernel themes.rs, docs/architecture/kernel-api.md). */
import type { ActiveLayout, LayoutChoice, LayoutPresetEntry } from "./shell-layout";
export type Density = "compact" | "regular" | "comfortable";

/** The type roles a font is picked for (`--kx-font`, `-display`, `-serif`, `-mono`). */
export type FontRole = "ui" | "display" | "serif" | "mono";
export const FONT_ROLES: FontRole[] = ["ui", "display", "serif", "mono"];

/** A family the person may pick: a font package's (`plugin`) or one installed on this Mac. */
export interface FontOption { family: string; plugin?: string; pluginName?: string; license?: string; roles: FontRole[]; problem?: string }

export interface ThemeSwatch { window: string; sidebar: string; raised: string; text: string; secondary: string; accent: string; line: string }

/** How kind badges are drawn when the person overrides the mode: tinted or filled. */
export type Badges = "tinted" | "filled";

/** Drawn treatments a mode switches on (crates/key-plugin-api `ModeFlags`). */
export interface ModeFlags { filledBadges: boolean; solidCapsules: boolean; filledSelection: boolean; heavyTitles: boolean }

/** A mode of a theme as Settings shows it: the first is the theme's default. */
export interface ThemeModeEntry {
  id: string;
  name: string;
  description: string;
  flags: ModeFlags;
  preview: Partial<Record<"light" | "dark", ThemeSwatch>>;
}

/** An accent of Key's own theme. */
export interface AccentEntry { id: string; name: string; light: string; dark: string }

/** The theme every window applies. `id: null` is Key's own. */
export interface ActiveTheme {
  id: string | null;
  title: string;
  plugin?: string;
  /** Custom properties only, compiled and checked in Rust. */
  css: string;
  /** Colour tokens per appearance, for the browser add-on's panel. */
  colors: Partial<Record<"light" | "dark", Record<string, string>>>;
  /** Slot properties the theme sets (`sidebar.background`, `sidebar.material.solid`). */
  slots: string[];
  /** Package font files, served by main as `key-media://theme-fonts/<id>`. */
  fonts: { family: string; url: string; weight: number; italic: boolean }[];
  /** Families used when installed on this Mac. */
  systemFonts: string[];
  density: Density;
  /** The mode applied (the theme's default when the chosen one is gone). */
  mode?: string;
  /** Key's own accent; `null` under a plugin theme. */
  accent?: string | null;
  /** The drawn treatments, with the person's badge choice applied. */
  flags?: ModeFlags;
  /** Why a chosen theme is not applied (its plugin is off, a font is missing). */
  problem: string | null;
  /** The shell's layout every window draws (shared/shell-layout.ts). */
  layout?: ActiveLayout;
  /** The person's fonts per role, over the theme's. */
  fontChoice?: Partial<Record<FontRole, string>>;
  /** Picked families that are no longer available. */
  fontProblems?: string[];
}

export interface ThemeListEntry {
  id: string;
  plugin: string;
  pluginName: string;
  title: string;
  appearances: ("light" | "dark")[];
  preview: Partial<Record<"light" | "dark", ThemeSwatch>>;
  fonts: string[];
  systemFonts: string[];
  modes?: ThemeModeEntry[];
  problem: string | null;
}

export interface ThemeList {
  themes: ThemeListEntry[];
  active: string | null;
  mode?: string;
  accent?: string | null;
  badges?: Badges | null;
  density: Density;
  /** Key's own theme: its modes and accents. */
  key?: { modes: ThemeModeEntry[]; accents: AccentEntry[] };
  /** Theme manifests refused at load, with the validator's reason. */
  refused: { file: string; reason: string }[];
  unavailable?: boolean;
  /** Layout presets: Key's, then theme plugins'. */
  layouts?: LayoutPresetEntry[];
  layout?: ActiveLayout;
  fontChoice?: Partial<Record<FontRole, string>>;
  fontOptions?: FontOption[];
}

export interface ThemeChoice { theme?: string | null; mode?: string | null; accent?: string | null; badges?: Badges | null; density?: Density; layout?: LayoutChoice; fonts?: Partial<Record<FontRole, string | null>> }
