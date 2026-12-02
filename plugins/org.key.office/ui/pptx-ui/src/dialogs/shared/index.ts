// Registers its dialogs on pptxRegistry (see ../index.ts), and where the colour fields' palettes
// read the deck's theme colours: `design.variants`, the applied variant's (the host has no
// `doc.settings`).
import { registerThemeColors } from "@key/office-kit/dialogs/color";
import { query } from "@key/office-kit/dialogs/engine";
import { pptxRegistry } from "../../state/controller";

registerThemeColors(pptxRegistry, async (editor) => {
  const v = (await query(editor, "design.variants", {})) as { current?: number; variants?: { colors?: string[] }[] } | null;
  const colors = v?.variants?.[v.current ?? 0]?.colors;
  return Array.isArray(colors) && colors.length >= 10 ? colors.slice(0, 10) : null;
});
import "./font";
import "./paragraph";
import "./tabs";
import "./language";
import "./text-input";
import "./find-replace";
import "./symbol";
import "./link";
import "./date-time";
import "./paste-special";
import "./chart";
import "./smart-art";
