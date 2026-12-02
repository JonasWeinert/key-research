// The renderer build's check that pages other than the shell never reach the shell's start-up
// or its stylesheets (entry-isolation-plugin.ts).
import { describe, expect, it } from "vitest";
import { shellLeaks, type ChunkInfo } from "../../entry-isolation-plugin";

const chunk = (fileName: string, rest: Partial<ChunkInfo> = {}): ChunkInfo => ({ fileName, name: fileName.replace(/\.js$/, ""), imports: [], dynamicImports: [], css: [], ...rest });
const reviewed = new Map([["NoteEditor", "a note's tab"]]);

describe("shellLeaks", () => {
  const shell = chunk("index-a.js", { page: "index", shell: true, imports: ["react.js", "plugin-index.js"], css: ["styles.css", "native.css", "index.css"] });
  const shared = [chunk("react.js"), chunk("styles.js", { css: ["styles.css"] })];

  it("passes pages that share chunks and stylesheets with the shell but never reach its start-up", () => {
    const pdf = chunk("pdf.js", { page: "pdf", imports: ["react.js", "styles.js"], dynamicImports: ["plugin-index.js"], css: ["styles.css"] });
    const launcher = chunk("launcher.js", { page: "launcher", css: ["native.css"] });
    const pluginIndex = chunk("plugin-index.js", { dynamicImports: ["Search.js"] });
    expect(shellLeaks([shell, ...shared, pdf, launcher, pluginIndex, chunk("Search.js", { imports: ["react.js"] })], reviewed)).toEqual([]);
  });

  it("names a lazy path from another page into the shell's entry chunk", () => {
    const pdf = chunk("pdf.js", { page: "pdf", dynamicImports: ["plugin-index.js"] });
    const pluginIndex = chunk("plugin-index.js", { dynamicImports: ["CanvasPage.js"] });
    const canvas = chunk("CanvasPage.js", { imports: ["index-a.js"] });
    expect(shellLeaks([shell, ...shared, pdf, pluginIndex, canvas], reviewed)).toEqual(["pdf: pdf.js → plugin-index.js → CanvasPage.js → index-a.js"]);
  });

  it("leaves out a reviewed lazy chunk, but not a page that imports the shell itself", () => {
    const pdf = chunk("pdf.js", { page: "pdf", dynamicImports: ["plugin-index.js"] });
    const pluginIndex = chunk("plugin-index.js", { dynamicImports: ["NoteEditor.js"] });
    const editor = chunk("NoteEditor.js", { imports: ["index-a.js"] });
    expect(shellLeaks([shell, ...shared, pdf, pluginIndex, editor], reviewed)).toEqual([]);
    // …nor what only it loads (the design system's index, which imports the shell's entry).
    const viaBarrel = chunk("NoteEditor.js", { imports: ["index-ds.js"] });
    expect(shellLeaks([shell, ...shared, pdf, pluginIndex, viaBarrel, chunk("index-ds.js", { name: "index", imports: ["index-a.js"] })], reviewed)).toEqual([]);
    const launcher = chunk("launcher.js", { page: "launcher", imports: ["index-a.js"] });
    expect(shellLeaks([shell, ...shared, launcher], reviewed)).toEqual(["launcher: launcher.js → index-a.js"]);
  });

  it("finds the shell's start-up in whichever chunk holds it", () => {
    const facade = chunk("index-f.js", { page: "index", imports: ["shell-code.js"] });
    const code = chunk("shell-code.js", { shell: true, css: ["index.css"] });
    const pdf = chunk("pdf.js", { page: "pdf", dynamicImports: ["CanvasPage.js"] });
    const canvas = chunk("CanvasPage.js", { imports: ["shell-code.js"] });
    expect(shellLeaks([facade, code, pdf, canvas], reviewed)).toEqual(["pdf: pdf.js → CanvasPage.js → shell-code.js"]);
  });

  it("names the shell's own stylesheets reached from another page", () => {
    const design = chunk("design.js", { page: "design-system", imports: ["settings.js"] });
    const settings = chunk("settings.js", { css: ["index.css"] });
    expect(shellLeaks([shell, ...shared, design, settings], reviewed)).toEqual(["design-system: design.js → settings.js → index.css"]);
  });
});
