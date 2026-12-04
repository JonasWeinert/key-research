// @vitest-environment jsdom
// Applying themes in a window (K10): live switching with no reload, CSS that is not custom
// properties refused, fonts only from the package URL, density, and Settings › Appearance.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ActiveTheme, ThemeList } from "../../shared/themes";
import { THEME_STYLE_ID, applyTheme, safeThemeCss, startThemeSync } from "./apply-theme";
import { activeFromCompiled, compiledThemes } from "./specimen-themes";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const [paper, contrast] = compiledThemes.map((c) => activeFromCompiled(c));
const KEY: ActiveTheme = { id: null, title: "Key", css: "", colors: {}, slots: [], fonts: [], systemFonts: [], density: "regular", problem: null };

function fakeFonts() {
  const added = new Set<{ family: string; source: string; d: FontFaceDescriptors }>();
  return {
    added,
    fonts: {
      create: (family: string, source: string, d: FontFaceDescriptors) => ({ family, source, d, load: () => Promise.resolve() }) as unknown as FontFace,
      set: { add: (f: never) => added.add(f), delete: (f: never) => added.delete(f) } as unknown as FontFaceSet,
    },
  };
}

afterEach(() => {
  applyTheme(KEY, { fonts: null });
  document.body.innerHTML = "";
});

describe("applying a theme", () => {
  it("switches live between themes and back to Key's own, in the same document", () => {
    const { added, fonts } = fakeFonts();
    const root = document.documentElement;
    applyTheme(paper, { fonts });
    const style = document.getElementById(THEME_STYLE_ID)!;
    expect(style.textContent).toContain("--kx-bg: #f7f2e8;");
    expect(root.dataset.kxTheme).toBe("org.key.theme-paper/paper");
    expect(root.dataset.kxSlots?.split(" ")).toEqual(expect.arrayContaining(["sidebar.material.solid", "note.page.background"]));
    expect(root.dataset.kxFonts).toBe("display serif");
    expect([...added].map((f) => [f.family, f.d.style, f.d.weight])).toEqual([
      ["Source Serif 4", "normal", "400"],
      ["Source Serif 4", "italic", "400"],
      ["Source Serif 4", "normal", "600"],
      ["Source Serif 4", "normal", "700"],
    ]);
    applyTheme({ ...contrast, density: "compact" }, { fonts });
    expect(document.getElementById(THEME_STYLE_ID)).toBe(style);
    expect(style.textContent).toContain("--kx-text: #000000;");
    expect(style.textContent).not.toContain("#f7f2e8");
    expect(added.size).toBe(0);
    expect(root.dataset.kxDensity).toBe("compact");
    expect(root.dataset.kxFonts).toBeUndefined();
    applyTheme(KEY, { fonts });
    expect(document.getElementById(THEME_STYLE_ID)).toBeNull();
    expect(root.dataset.kxTheme).toBeUndefined();
    expect(root.dataset.kxSlots).toBeUndefined();
    expect(root.dataset.kxDensity).toBeUndefined();
  });

  it("switches Key's modes live: the mode's custom properties and its drawn flags, then back", () => {
    const root = document.documentElement;
    const heard = vi.fn();
    document.addEventListener("kx-theme-applied", heard);
    const dense: ActiveTheme = {
      ...KEY,
      mode: "dense",
      flags: { filledBadges: true, solidCapsules: true, filledSelection: true, heavyTitles: true },
      css: ':root:root[data-theme="light"] {\n  --kx-row-h-library: 40px;\n  --kx-sidebar-solid: #e9e7da;\n}\n',
    };
    applyTheme(dense, { fonts: null });
    expect(document.getElementById(THEME_STYLE_ID)!.textContent).toContain("--kx-row-h-library: 40px;");
    expect(root.dataset.kxTheme).toBeUndefined();
    expect([root.dataset.kxMode, root.dataset.kxBadges, root.dataset.kxCapsules, root.dataset.kxSelection, root.dataset.kxTitles]).toEqual(["dense", "filled", "solid", "filled", "heavy"]);
    applyTheme({ ...dense, flags: { ...dense.flags!, filledBadges: false } }, { fonts: null });
    expect(root.dataset.kxBadges).toBeUndefined();
    applyTheme(KEY, { fonts: null });
    expect(document.getElementById(THEME_STYLE_ID)).toBeNull();
    expect(root.dataset.kxMode).toBeUndefined();
    expect(root.dataset.kxSelection).toBeUndefined();
    expect(heard).toHaveBeenCalledTimes(3);
    document.removeEventListener("kx-theme-applied", heard);
  });

  it("follows changes from other windows through the bridge", async () => {
    let push: (t: unknown) => void = () => {};
    const stop = startThemeSync({ active: async () => paper, onChange: (cb) => ((push = cb), () => {}) });
    await vi.waitFor(() => expect(document.documentElement.dataset.kxTheme).toBe(paper.id));
    push(contrast);
    expect(document.documentElement.dataset.kxTheme).toBe(contrast.id);
    stop();
  });

  it("refuses anything that is not custom properties, and remote fonts", () => {
    for (const bad of [
      ":root:root[data-theme=\"light\"] {\n  --kx-bg: #fff;\n}\nbody { display: none; }\n",
      ":root:root[data-theme=\"light\"] {\n  --kx-bg: url(https://evil.example/x.png);\n}\n",
      ":root:root[data-theme=\"light\"] {\n  --kx-bg: #fff; } * { color: red;\n}\n",
      "@import url(https://evil.example/x.css);\n",
      ":root:root[data-theme=\"light\"] {\n  background: red;\n}\n",
    ]) expect(safeThemeCss(bad)).toBeNull();
    expect(safeThemeCss(paper.css)).toBe(paper.css);
    vi.spyOn(console, "error").mockImplementation(() => {});
    applyTheme({ ...paper, css: "body { display: none }" }, { fonts: null });
    expect(document.getElementById(THEME_STYLE_ID)).toBeNull();
    expect(document.documentElement.dataset.kxTheme).toBeUndefined();
    const { added, fonts } = fakeFonts();
    applyTheme({ ...paper, fonts: [{ family: "Remote", url: "https://fonts.example.com/r.woff2", weight: 400, italic: false }, { family: "Data", url: "data:font/woff2;base64,AAAA", weight: 400, italic: false }, ...paper.fonts.slice(0, 1)] }, { fonts });
    expect([...added].map((f) => f.family)).toEqual(["Source Serif 4"]);
    expect([...added][0].source).toMatch(/^url\("key-media:\/\/theme-fonts\/[0-9a-f]{32}\.ttf"\)$/);
  });

  it("never touches document content: no theme sets a content colour, and slots never style it", () => {
    // Highlight, reading-mode and slide-show colours are the document's (CLAUDE.md rule 3).
    for (const t of [paper, contrast]) expect(t.css).not.toMatch(/--kx-(reading|web-hl|show|hl)-/);
    const css = readFileSync(resolve(__dirname, "theme.css"), "utf8");
    const selectors = css.replace(/\/\*[\s\S]*?\*\//g, "").split("{").map((s) => s.split("}").pop()!.trim()).filter(Boolean);
    // A slot's own name ("reader.canvas.background", the area around the pages) is not what it styles.
    for (const s of selectors.map((s) => s.replace(/\[data-kx-slots~="[^"]*"\]/g, ""))) expect(s).not.toMatch(/ProseMirror|canvas|\.kx-highlight|pdf-page|textLayer|annotation|kx-note-page-inner|data-color/);
  });
});

describe("Settings › Appearance", () => {
  it("shows the themes with previews and chooses one, density too", async () => {
    const { default: AppearanceSettings } = await import("./AppearanceSettings");
    const list: ThemeList = {
      themes: compiledThemes.map((c) => ({ id: c.id, plugin: c.plugin, pluginName: c.title, title: c.title, appearances: c.appearances, preview: c.preview, fonts: [...new Set(c.fonts.map((f) => f.family))], systemFonts: c.systemFonts, problem: null })),
      active: null, density: "regular", refused: [{ file: "com.example.bad.json", reason: "contributes.themes[0].tokens.kx-bg: tokens are kx-* names with plain values, never CSS: URLs are not allowed in theme values; use a plain value" }],
    };
    const choose = vi.fn(async (c) => ({ ...KEY, id: c.theme ?? null }));
    const api = { list: vi.fn(async () => list), active: async () => KEY, choose };
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<AppearanceSettings api={api} />));
    const tiles = [...host.querySelectorAll<HTMLButtonElement>(".kx-appearance-tile")];
    expect(tiles.map((t) => t.querySelector(".kx-appearance-name")!.textContent)).toEqual(["Key", "Paper", "High contrast"]);
    expect(tiles[0].getAttribute("aria-checked")).toBe("true");
    expect(tiles[1].querySelector<HTMLElement>(".kx-appearance-mini")!.style.getPropertyValue("--p-window")).toBe("#f7f2e8");
    expect(host.textContent).toContain("com.example.bad.json was not loaded: tokens.kx-bg");
    await act(async () => tiles[1].click());
    expect(choose).toHaveBeenCalledWith({ theme: "org.key.theme-paper/paper" });
    await act(async () => host.querySelector<HTMLButtonElement>(".kx-appearance-density button")!.click());
    expect(choose).toHaveBeenLastCalledWith({ density: "compact" });
    choose.mockRejectedValueOnce(new Error("Error invoking remote method 'key:theme-choose': Error: Paper is missing fonts/x.ttf"));
    await act(async () => tiles[2].click());
    expect(host.querySelector("[role=alert]")!.textContent).toBe("Paper is missing fonts/x.ttf");
    act(() => root.unmount());
    // The first import of Settings loads every plugin's renderer part.
  }, 30_000);

  it("shows the selected theme's modes, Key's accents and the badge choice", async () => {
    const { default: AppearanceSettings } = await import("./AppearanceSettings");
    const swatch = { window: "#ffffff", sidebar: "#ececee", raised: "#ffffff", text: "#1d1d1f", secondary: "#67676c", accent: "#3e7d2c", line: "rgb(0 0 0 / 0.08)" };
    const flags = { filledBadges: false, solidCapsules: false, filledSelection: false, heavyTitles: false };
    const list: ThemeList = {
      themes: [], active: null, mode: "default", accent: "green", badges: null, density: "regular", refused: [],
      key: {
        modes: [
          { id: "default", name: "Default", description: "Native proportions.", flags, preview: { light: swatch, dark: swatch } },
          { id: "dense", name: "Dense", description: "Smaller rows.", flags: { ...flags, filledBadges: true }, preview: { light: { ...swatch, sidebar: "#e9e7da" }, dark: swatch } },
        ],
        accents: [{ id: "green", name: "Key green", light: "#3e7d2c", dark: "#7fb85a" }, { id: "blue", name: "Blue", light: "#0a6cff", dark: "#3d8bff" }],
      },
    };
    // The kernel keeps the choice: the next list reflects it.
    const choose = vi.fn(async (c: { mode?: string | null }) => {
      if (c.mode !== undefined) list.mode = c.mode ?? "default";
      return KEY;
    });
    const api = { list: vi.fn(async () => ({ ...list })), active: async () => KEY, choose };
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<AppearanceSettings api={api} />));
    const modes = [...host.querySelectorAll<HTMLButtonElement>(".kx-appearance-modes .kx-appearance-tile")];
    expect(modes.map((t) => t.querySelector(".kx-appearance-name")!.textContent)).toEqual(["Default", "Dense"]);
    expect(modes[0].getAttribute("aria-checked")).toBe("true");
    expect(modes[1].querySelector<HTMLElement>(".kx-appearance-mini")!.style.getPropertyValue("--p-sidebar")).toBe("#e9e7da");
    await act(async () => modes[1].click());
    expect(choose).toHaveBeenLastCalledWith({ mode: "dense" });
    expect(modes[1].getAttribute("aria-checked")).toBe("true");
    const accents = [...host.querySelectorAll<HTMLButtonElement>(".kx-appearance-accent")];
    expect(accents.map((a) => a.getAttribute("aria-label"))).toEqual(["Key green", "Blue"]);
    await act(async () => accents[1].click());
    expect(choose).toHaveBeenLastCalledWith({ accent: "blue" });
    const badges = [...host.querySelectorAll<HTMLButtonElement>("[aria-label='Kind badges'] button")];
    expect(badges.map((b) => b.textContent)).toEqual(["Automatic", "Tinted", "Filled"]);
    await act(async () => badges[2].click());
    expect(choose).toHaveBeenLastCalledWith({ badges: "filled" });
    act(() => root.unmount());
  }, 30_000);
});
