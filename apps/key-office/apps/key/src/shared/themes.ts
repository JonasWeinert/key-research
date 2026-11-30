/** Themes as the kernel gives them (crates/key-kernel themes.rs, docs/architecture/kernel-api.md). */
export type Density = "compact" | "regular" | "comfortable";

export interface ThemeSwatch { window: string; sidebar: string; raised: string; text: string; secondary: string; accent: string; line: string }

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
  /** Why a chosen theme is not applied (its plugin is off, a font is missing). */
  problem: string | null;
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
  problem: string | null;
}

export interface ThemeList {
  themes: ThemeListEntry[];
  active: string | null;
  density: Density;
  /** Theme manifests refused at load, with the validator's reason. */
  refused: { file: string; reason: string }[];
  unavailable?: boolean;
}

export interface ThemeChoice { theme?: string | null; density?: Density }
