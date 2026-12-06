// The app icons the editor reaches by name (app.ts) stay the app set's drawings.
import { describe, expect, it } from "vitest";
import { glyphs as appGlyphs, type Glyph as AppGlyph } from "@key-reader/ui/glyphs";
import { APP_ALIASES } from "./app";
import { glyphs, type Glyph } from "./glyphs";
import { glyphOf } from "./index";

const app = appGlyphs as Record<string, AppGlyph>;
const editor = glyphs as Record<string, Glyph>;
/** The app icons the editor took over under their own names (once copies in app.ts). */
const SHARED = new Set(["external", "list", "eye", "eyeOff", "pause", "skipBack", "skipForward", "stop", "reply", "trash", "remove", "home", "folder", "openFile", "export", "print", "shield", "history", "recover", "unlock", "cite", "references"]);
const drawing = (g: Glyph | AppGlyph | undefined) => [g?.ink ?? "", g?.caret ?? "", g?.fill ?? ""];

describe("app icons in the editor", () => {
  it("aliases an app icon only to an editor icon with the same drawing", () => {
    for (const [name, alias] of Object.entries(APP_ALIASES)) expect(drawing(editor[alias]), `${name} → ${alias}`).toEqual(drawing(app[name]));
  });

  it("drops an alias once the editor set has the name itself", () => {
    expect(Object.keys(APP_ALIASES).filter((name) => name in editor)).toEqual([]);
  });

  it("draws an app icon the editor set holds under the app's name as the app does", () => {
    for (const name of Object.keys(editor)) if (name in app && SHARED.has(name)) expect(drawing(editor[name]), name).toEqual(drawing(app[name]));
  });

  it("answers the drawing for editor names, app names and nothing else", () => {
    expect(glyphOf("bold")).toBe(editor.bold);
    expect(glyphOf("lock")).toBe(editor.restrictEditing);
    expect(drawing(glyphOf("trash"))).toEqual(drawing(app.trash));
    expect(glyphOf("toString")).toBeUndefined();
  });
});
