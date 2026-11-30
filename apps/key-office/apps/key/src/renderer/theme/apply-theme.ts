// Applies a plugin theme in this window (K10): the custom properties the kernel compiled (Rust,
// crates/key-plugin-api theme.rs), the slots and density as root attributes for theme.css, and
// the theme's font files with FontFace from `key-media://theme-fonts/…`. Live: a change from
// any window arrives as `theme-changed` and applies with no reload. Never a remote font, never
// a selector from a plugin; document content has no token here and keeps its own colours.
import type { ActiveTheme } from "../../shared/themes";
import "./theme.css";

export const THEME_STYLE_ID = "kx-plugin-theme";
const FONT_PREFIX = "key-media://theme-fonts/";

/** The compiled CSS, line by line: only the four theme blocks and `--kx-*` declarations. */
export function safeThemeCss(css: string): string | null {
  for (const raw of css.split("\n")) {
    const line = raw.trim();
    if (!line || line === "}") continue;
    if (/^:root:root(\[data-theme="(light|dark)"\]|:not\(\[data-theme="(light|dark)"\]\)) \{$/.test(line)) continue;
    if (/^@media \(prefers-color-scheme: (light|dark)\) \{$/.test(line)) continue;
    const decl = /^--kx-[a-z0-9_-]+: ([^;{}]+);$/.exec(line);
    if (decl && !/url\(|@|\\|\/\*|expression|image/i.test(decl[1])) continue;
    return null;
  }
  return css;
}

const fontRoles = (css: string) => ["ui", "display", "serif", "mono"].filter((role) => css.includes(`--kx-font${role === "ui" ? "" : `-${role}`}:`));

let loaded: FontFace[] = [];

export interface ApplyOptions {
  doc?: Document;
  /** FontFace and the document's font set; absent in tests without a font loader. */
  fonts?: { create(family: string, source: string, descriptors: FontFaceDescriptors): FontFace; set: FontFaceSet } | null;
}

/** Applies `theme` (Key's own when its id is null). Refuses CSS that is not custom properties. */
export function applyTheme(theme: ActiveTheme, options: ApplyOptions = {}): boolean {
  const doc = options.doc ?? document;
  const root = doc.documentElement;
  const css = theme.id ? safeThemeCss(theme.css) : "";
  if (css === null) {
    console.error(`Key refused the theme ${theme.title}: it is not only custom properties`);
    return applyTheme({ ...theme, id: null, css: "", slots: [], fonts: [] }, options);
  }
  let style = doc.getElementById(THEME_STYLE_ID) as HTMLStyleElement | null;
  if (css) {
    if (!style) {
      style = doc.createElement("style");
      style.id = THEME_STYLE_ID;
    }
    // Last in the head, after every stylesheet; the blocks' specificity wins regardless.
    doc.head.append(style);
    if (style.textContent !== css) style.textContent = css;
  } else style?.remove();
  const set = (name: string, value: string | null) => (value ? root.setAttribute(name, value) : root.removeAttribute(name));
  set("data-kx-theme", theme.id);
  set("data-kx-slots", theme.id && theme.slots.length ? theme.slots.join(" ") : null);
  set("data-kx-fonts", css ? fontRoles(css).join(" ") || null : null);
  set("data-kx-density", theme.density && theme.density !== "regular" ? theme.density : null);

  const fonts = options.fonts === undefined ? browserFonts(doc) : options.fonts;
  if (fonts) {
    for (const face of loaded) fonts.set.delete(face);
    loaded = [];
    if (theme.id && css) {
      for (const f of theme.fonts) {
        // Only files main serves from inside the theme's package; nothing else is fetched.
        if (!f.url.startsWith(FONT_PREFIX) || !/^[0-9a-f]{32}\.(woff2|otf|ttf)$/.test(f.url.slice(FONT_PREFIX.length))) continue;
        const face = fonts.create(f.family, `url("${f.url}")`, { weight: String(f.weight), style: f.italic ? "italic" : "normal", display: "swap" });
        fonts.set.add(face);
        loaded.push(face);
        void face.load().catch(() => console.warn(`Key could not load ${f.family} from its theme; Key's font is used`));
      }
    }
  }
  return true;
}

function browserFonts(doc: Document): ApplyOptions["fonts"] {
  if (typeof FontFace === "undefined" || !doc.fonts) return null;
  return { create: (family, source, descriptors) => new FontFace(family, source, descriptors), set: doc.fonts };
}

interface ThemeBridge {
  active(): Promise<ActiveTheme>;
  onChange(callback: (theme: unknown) => void): () => void;
}

/** Applies the active theme now and every change after; returns the unsubscribe. */
export function startThemeSync(bridge: ThemeBridge | undefined = (window as unknown as { key?: { theme?: ThemeBridge } }).key?.theme): () => void {
  if (!bridge) return () => {};
  let latest = 0;
  const seq = ++latest;
  void bridge.active().then((t) => { if (seq === latest) applyTheme(t); }, () => {});
  return bridge.onChange((t) => { latest++; applyTheme(t as ActiveTheme); });
}
