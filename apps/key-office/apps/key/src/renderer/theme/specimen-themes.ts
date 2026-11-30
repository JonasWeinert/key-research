// Key's first-party themes as the kernel compiles them (first-party-themes.json, kept current
// by crates/key-plugin-api tests/themes.rs), for tests and specimens without a kernel.
import type { ActiveTheme, Density, ThemeSwatch } from "../../shared/themes";
import compiled from "./first-party-themes.json";

export interface CompiledTheme {
  id: string;
  plugin: string;
  title: string;
  appearances: ("light" | "dark")[];
  css: string;
  slots: string[];
  fonts: { family: string; role: string; path: string; weight: number; italic: boolean; appearance: "light" | "dark" }[];
  preview: Partial<Record<"light" | "dark", ThemeSwatch>>;
  systemFonts: string[];
  colors: Partial<Record<"light" | "dark", Record<string, string>>>;
}

export const compiledThemes = compiled as CompiledTheme[];

/** What main would send for a compiled theme; font URLs as main names them. */
export function activeFromCompiled(c: CompiledTheme, density: Density = "regular"): ActiveTheme {
  const seen = new Set<string>();
  const fonts = c.fonts
    .filter((f) => !seen.has(f.path) && seen.add(f.path))
    .map((f, i) => ({ family: f.family, url: `key-media://theme-fonts/${String(i).padStart(32, "0")}.${f.path.split(".").pop()}`, weight: f.weight, italic: f.italic, path: f.path }));
  return { id: c.id, title: c.title, plugin: c.plugin, css: c.css, colors: c.colors, slots: c.slots, fonts, systemFonts: c.systemFonts, density, problem: null };
}
