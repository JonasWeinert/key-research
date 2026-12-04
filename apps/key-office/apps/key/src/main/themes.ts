// Themes in main (K10, docs/architecture/plugins.md §4.2). The kernel lists, checks and keeps
// the choice and compiles the theme (crates/key-plugin-api theme.rs); this file only carries it
// to every Key window, serves the theme's font files from inside its package as
// `key-media://theme-fonts/<id>` (never a remote URL), and gives the browser add-on's panel the
// colour tokens. While the kernel is down, windows keep Key's own theme.
import { createHash } from "node:crypto";
import { extname } from "node:path";
import { pathToFileURL } from "node:url";
import type { IpcMain, WebContents } from "electron";
import type { KernelClient } from "./kernel/client";
import { FONT_ROLES, type ActiveTheme, type Density, type FontRole, type ThemeList, type ThemeChoice } from "../shared/themes";
import { checkLayoutChoice } from "../shared/shell-layout";

export const THEME_CHANNELS = ["key:theme-active", "key:theme-list", "key:theme-choose"] as const;
export const THEME_FONT_HOST = "theme-fonts";
const FONT_TYPES: Record<string, string> = { ".woff2": "font/woff2", ".otf": "font/otf", ".ttf": "font/ttf" };

interface KernelActive extends Omit<ActiveTheme, "fonts"> {
  fonts: { family: string; file: string; weight: number; italic: boolean }[];
}

export const KEY_THEME: ActiveTheme = { id: null, title: "Key", css: "", colors: {}, slots: [], fonts: [], systemFonts: [], density: "regular", mode: "default", accent: "green", problem: null };

export class ThemeService {
  /** Font id → absolute path the kernel resolved inside the package. */
  private files = new Map<string, string>();
  private timer?: ReturnType<typeof setTimeout>;
  private last: ActiveTheme = KEY_THEME;

  constructor(private readonly o: {
    kernel: () => KernelClient | undefined;
    targets: () => WebContents[];
    /** Publishes the live event `theme.changed` on main's bus (K6); its listener calls `send`.
     *  Without it the theme goes to the windows directly. */
    publish?: (theme: ActiveTheme) => void;
  }) {}

  /** The theme every window applies, with font files as `key-media://theme-fonts/…` URLs. */
  async active(): Promise<ActiveTheme> {
    const kernel = this.o.kernel();
    if (!kernel || kernel.isDown() || !kernel.available()) return this.last;
    const raw = await kernel.invoke<KernelActive>("themes.active").catch(() => undefined);
    if (!raw) return this.last;
    const fonts = raw.fonts.map((f) => {
      const ext = extname(f.file).toLowerCase();
      const id = createHash("sha256").update(f.file).digest("hex").slice(0, 32) + ext;
      this.files.set(id, f.file);
      return { family: f.family, url: `key-media://${THEME_FONT_HOST}/${id}`, weight: f.weight, italic: f.italic };
    });
    this.last = { ...raw, fonts };
    return this.last;
  }

  async list(): Promise<ThemeList> {
    const kernel = this.o.kernel();
    if (!kernel || kernel.isDown()) return { themes: [], active: null, density: this.last.density, refused: [], unavailable: true };
    return kernel.invoke<ThemeList>("themes.list");
  }

  /** Refused (unknown theme, fonts that do not resolve) with the kernel's reason. */
  async choose(choice: ThemeChoice): Promise<ActiveTheme> {
    const kernel = this.o.kernel();
    if (!kernel) throw Error("Key's kernel is not running; the theme stays as it is");
    await kernel.invoke("themes.choose", { ...choice });
    return this.broadcast();
  }

  /** Publishes the active theme as the live event `theme.changed`: UI state, never a fact
   *  (the choice itself is kept and audited by the kernel). */
  async broadcast(): Promise<ActiveTheme> {
    const theme = await this.active();
    if (this.o.publish) this.o.publish(theme);
    else this.send(theme);
    return theme;
  }

  /** Sends a theme to every Key window (shells, readers, the workspaces window). */
  send(theme: ActiveTheme) {
    for (const wc of this.o.targets()) if (!wc.isDestroyed()) wc.send("theme-changed", theme);
  }

  /** Kernel events that change what windows show: a choice, or a theme plugin turned off or on. */
  kernelEvent(name: string) {
    if (name !== "theme.changed" && name !== "plugin.stateChanged") return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.broadcast().catch(() => undefined), 30);
  }

  /** A font file for `key-media://theme-fonts/<id>`: only ids this service handed out. */
  font(id: string): { path: string; type: string } | undefined {
    const path = this.files.get(id);
    return path ? { path, type: FONT_TYPES[extname(path).toLowerCase()] ?? "application/octet-stream" } : undefined;
  }

  /** The accent of the theme Key last applied, for things main draws on pages (the Find PDF
   *  pointer). Key green when the theme keeps Key's own accent (native.css). */
  accent(dark: boolean): string {
    const own = this.last.colors?.[dark ? "dark" : "light"]?.["kx-accent"];
    return own && /^#[0-9a-f]{6}$/i.test(own) ? own : dark ? "#7fb85a" : "#3e7d2c";
  }

  /** The add-on's panel takes colours only (no fonts, no slots): a plugin theme's, or Key's
   *  own mode and accent when they change any colour. */
  async extensionTheme(): Promise<{ id: string; colors: ActiveTheme["colors"] } | undefined> {
    const theme = await this.active().catch(() => KEY_THEME);
    const any = Object.values(theme.colors ?? {}).some((c) => c && Object.keys(c).length > 0);
    if (!theme.id && !any) return undefined;
    return { id: theme.id ?? `key/${theme.mode ?? "default"}/${theme.accent ?? "green"}`, colors: theme.colors };
  }
}

/** Key's own pages among all web contents (never a web page or a saved snapshot). */
export function keyPages(all: WebContents[], rendererDir: string, devUrl = process.env.ELECTRON_RENDERER_URL): WebContents[] {
  const local = pathToFileURL(rendererDir).toString().replace(/\/?$/, "/");
  return all.filter((wc) => {
    const url = wc.getURL();
    return url.startsWith(local) || (!!devUrl && (url === devUrl || url.startsWith(devUrl.replace(/\/?$/, "/")) || url.startsWith(`${devUrl}#`)));
  });
}

const DENSITIES: Density[] = ["compact", "regular", "comfortable"];

/** Checks a renderer's request before it reaches the kernel (which checks it again). */
export function themeChoice(input: unknown): ThemeChoice {
  if (!input || typeof input !== "object") throw Error("Choose a theme, a mode, an accent, a density or a layout");
  const value = input as Record<string, unknown>;
  const out: ThemeChoice = {};
  if ("theme" in value) {
    if (value.theme !== null && (typeof value.theme !== "string" || !/^[a-z0-9.-]+\/[a-z0-9-]+$/.test(value.theme))) throw Error("Not a theme id");
    out.theme = value.theme as string | null;
  }
  if ("density" in value) {
    if (!DENSITIES.includes(value.density as Density)) throw Error("Density is compact, regular or comfortable");
    out.density = value.density as Density;
  }
  // Modes and accents are short ids; the kernel checks they exist.
  for (const key of ["mode", "accent"] as const) {
    if (!(key in value)) continue;
    const v = value[key];
    if (v !== null && (typeof v !== "string" || !/^[a-z0-9-]{1,32}$/.test(v))) throw Error(`Not a ${key} id`);
    out[key] = v as string | null;
  }
  if ("badges" in value) {
    if (value.badges !== null && value.badges !== "tinted" && value.badges !== "filled") throw Error("Badges are tinted, filled or the mode's own");
    out.badges = value.badges as ThemeChoice["badges"];
  }
  if ("layout" in value) out.layout = checkLayoutChoice(value.layout);
  if ("fonts" in value) {
    const fonts = value.fonts;
    if (!fonts || typeof fonts !== "object") throw Error("Fonts are chosen per role");
    out.fonts = {};
    for (const [role, family] of Object.entries(fonts)) {
      if (!FONT_ROLES.includes(role as FontRole)) throw Error(`No font role ${role}`);
      // A family name only: letters, digits, spaces and hyphens (the kernel checks it exists).
      if (family !== null && (typeof family !== "string" || !/^[\p{L}\p{N} -]{1,64}$/u.test(family))) throw Error("Not a font family");
      out.fonts[role as FontRole] = family as string | null;
    }
  }
  return out;
}

export function registerThemeIpc(ipc: Pick<IpcMain, "handle" | "removeHandler">, themes: ThemeService, requireShell: (sender: number) => void): () => void {
  // Every Key window applies the theme (the workspaces window and readers too).
  ipc.handle(THEME_CHANNELS[0], () => themes.active());
  ipc.handle(THEME_CHANNELS[1], (event) => { requireShell(event.sender.id); return themes.list(); });
  ipc.handle(THEME_CHANNELS[2], (event, choice: unknown) => { requireShell(event.sender.id); return themes.choose(themeChoice(choice)); });
  return () => THEME_CHANNELS.forEach((channel) => ipc.removeHandler(channel));
}
