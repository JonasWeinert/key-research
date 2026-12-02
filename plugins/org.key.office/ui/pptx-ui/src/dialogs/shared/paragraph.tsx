// Paragraph (Home › Paragraph ↘, Line Spacing › Line Spacing Options…): the office kit's
// Paragraph dialog bound to DeckCraft. PowerPoint's one page: alignment, indentation before and
// after text with a first-line or hanging indent, spacing before/after and line spacing. It opens
// on the engine's seed (`format.paragraphDialog {}` → dialog `paragraph`), else `format.ruler`;
// OK runs one `format.paragraphDialog` with only what changed. Tabs… opens Tabs over it, which
// applies its stops on OK and comes back here, as egui's does.
import { query } from "@key/office-kit/dialogs/engine";
import { registerParagraphDialog, type ParagraphBinding, type ParagraphOptions } from "@key/office-kit/dialogs/shared/paragraph";
import { pptxRegistry } from "../../state/controller";
import { engineSeed, paraFormFromSeed, paragraphDialogParams, paraSeedFromRuler, requestSeed } from "./text-params";

export const DECK_PARAGRAPH_OPTIONS: ParagraphOptions = {
  pages: [["indents", "Indents and Spacing"]],
  aligns: [
    ["left", "Left"],
    ["center", "Centered"],
    ["right", "Right"],
    ["justify", "Justified"],
    ["justLow", "Justify Low"],
    ["distribute", "Distributed"],
  ],
  rules: [
    ["single", "Single"],
    ["onePointFive", "1.5 lines"],
    ["double", "Double"],
    ["exactly", "Exactly"],
    ["multiple", "Multiple"],
  ],
  direction: false,
  mirror: false,
  contextual: false,
  leftLabel: "Before text",
  rightLabel: "After text",
};

export const pptxParagraph: ParagraphBinding = {
  options: DECK_PARAGRAPH_OPTIONS,
  async load(editor, props) {
    const seed =
      requestSeed(props) ??
      (await engineSeed(editor, "format.paragraphDialog", "paragraph")) ??
      paraSeedFromRuler((await query<Record<string, unknown>>(editor, "format.ruler").catch(() => ({}))) ?? {});
    return paraFormFromSeed(seed);
  },
  async apply({ editor, form, start }) {
    const params = paragraphDialogParams(form, start);
    if (params) await editor.run("format.paragraphDialog", params);
    return true;
  },
  footer({ editor, form }) {
    return (
      <button type="button" className="kdx-button" disabled={!form} onClick={() => editor.openDialog("tabs", {})}>
        Tabs…
      </button>
    );
  },
};

registerParagraphDialog(pptxRegistry, "paragraph", pptxParagraph);
