// Font (Home › Font ↘, Cmd+T, the Character Spacing menu's More Spacing…): the office kit's Font
// dialog bound to DeckCraft. It opens on the engine's seed (`format.fontDialog {}` asks the UI to
// open `font` with the selection's values), else `format.state`; OK runs one `format.fontDialog`
// with only what changed (egui's dialogs/font.rs sends every field; a mixed selection keeps the rest).
import { query } from "@key/office-kit/dialogs/engine";
import { registerFontDialog, type FontBinding, type FontOptions } from "@key/office-kit/dialogs/shared/font";
import { loadFonts } from "@key/office-kit/ribbon/controls";
import type { EditorController } from "@key/office-kit/state/editor";
import { pptxRegistry } from "../../state/controller";
import type { SelectionGeometry } from "../../engine/protocol";
import { engineSeed, fontDialogParams, fontFormFromSeed, fontSeedFromState, requestSeed } from "./text-params";

/** DeckCraft's character formatting: its underline styles, single/double strike, super/subscript, caps, spacing. */
export const DECK_FONT_OPTIONS: FontOptions = {
  underlines: [
    ["none", "(none)"],
    ["sng", "Single"],
    ["dbl", "Double"],
    ["heavy", "Heavy"],
    ["dotted", "Dotted"],
    ["dash", "Dashed"],
    ["wavy", "Wavy"],
  ],
  eastAsian: false,
  doubleStrike: true,
  smallCaps: true,
  caps: true,
  hidden: false,
  scale: false,
  position: false,
  kerning: false,
  colorEmpty: null,
  spacingPresets: [
    [-3, "Very Tight"],
    [-1.5, "Tight"],
    [0, "Normal"],
    [3, "Loose"],
    [6, "Very Loose"],
  ],
};

const selection = (editor: EditorController) => editor.state.selection as unknown as Partial<SelectionGeometry>;

/** The theme fonts and fonts in the deck first, then the installed ones. */
async function deckFonts(editor: EditorController): Promise<string[]> {
  const [installed, used] = await Promise.all([loadFonts(editor), query<unknown>(editor, "font.used").catch(() => [])]);
  const inDeck = (Array.isArray(used) ? used : []).filter((f): f is string => typeof f === "string" && !!f);
  return [...new Set([...inDeck, ...installed])];
}

export const pptxFont: FontBinding = {
  options: DECK_FONT_OPTIONS,
  advancedLabel: "Character Spacing",
  fonts: deckFonts,
  async load(editor, props) {
    const seed =
      requestSeed(props) ?? (await engineSeed(editor, "format.fontDialog", "font")) ?? fontSeedFromState((await query<Record<string, unknown>>(editor, "format.state").catch(() => ({}))) ?? {});
    return fontFormFromSeed(seed, selection(editor).caret?.color);
  },
  async ok({ editor, form, start, close }) {
    const params = fontDialogParams(form, start);
    if (params) await editor.run("format.fontDialog", params);
    close();
  },
  sampleText: (editor) => selection(editor).text,
};

registerFontDialog(pptxRegistry, "font", pptxFont);
