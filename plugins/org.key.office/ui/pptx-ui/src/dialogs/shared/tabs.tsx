// Tabs (Home › Paragraph › Tabs…, Paragraph › Tabs…): the office kit's Tabs dialog bound to
// DeckCraft. The selected paragraphs' stops (left, center, right, decimal; no leaders) and the
// default interval, from the engine's seed (`format.tabs {}` → dialog `tabs`), else `format.ruler`;
// OK runs one `format.tabs` with the whole list (`set` replaces all) and/or `defaultTab`.
import { query } from "@key/office-kit/dialogs/engine";
import { registerTabsDialog, type TabsBinding, type TabsOptions } from "@key/office-kit/dialogs/shared/tabs";
import { pptxRegistry } from "../../state/controller";
import { engineSeed, MAX_TAB_STOPS, requestSeed, tabsDialogParams, tabsFromSeed } from "./text-params";

const ALIGNS: [string, string][] = [
  ["l", "Left"],
  ["ctr", "Center"],
  ["r", "Right"],
  ["dec", "Decimal"],
];

export const DECK_TABS_OPTIONS: TabsOptions = {
  aligns: ALIGNS,
  leaders: null,
  maxStops: MAX_TAB_STOPS,
  detail: (t) => (t.align === "l" ? undefined : ALIGNS.find(([v]) => v === t.align)?.[1]),
};

export const pptxTabs: TabsBinding = {
  options: DECK_TABS_OPTIONS,
  async load(editor, props) {
    const seed =
      requestSeed(props) ?? (await engineSeed(editor, "format.tabs", "tabs")) ?? ((await query<Record<string, unknown>>(editor, "format.ruler").catch(() => ({}))) ?? {});
    return tabsFromSeed(seed);
  },
  async ok({ editor, close, basis, defaultBasis, stops, interval }) {
    const params = tabsDialogParams(basis, defaultBasis, stops, interval);
    if (params) await editor.run("format.tabs", params);
    close();
  },
};

registerTabsDialog(pptxRegistry, "tabs", pptxTabs);
