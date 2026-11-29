// Tabs (Paragraph › Tabs…, or `para.tabs` without settings). Port of egui's Tabs dialog
// (dialogs_para.rs): the caret paragraph's stops (`para.state` tabs, without Clear marks) and the
// document's default interval (`doc.settings` defaultTab). OK runs one `para.tabs` with what changed:
// `set` (new or changed stops), `clear` (positions cleared), `clearAll`, `default`.
// Child mode (style forms): `onResult` answers `{tabs}` (the full stop list) and `{default}`.
// The dialog's body is the office kit's (`@key/office-kit/dialogs/shared`); this is Word's binding.
import { registerTabsDialog, type TabsBinding, type TabsOptions, type TabStop as KitTabStop } from "@key/office-kit/dialogs/shared/tabs";
import { docxRegistry } from "../../state/editor";
import { arr, num, obj, query, str } from "../shared";

export { TabsDialog } from "@key/office-kit/dialogs/shared/tabs";

export type TabAlign = "left" | "center" | "right" | "decimal" | "bar";
export type TabLeader = "none" | "dot" | "hyphen" | "underscore" | "middleDot";
export type TabStop = KitTabStop<TabAlign, TabLeader>;

const MAX_STOPS = 64;
const same = (a: TabStop, b: TabStop) => Math.abs(a.pos - b.pos) < 1e-3 && a.align === b.align && a.leader === b.leader;

/** `para.tabs` params for what changed, or null. */
export function tabsParams(basis: TabStop[], defaultBasis: number, stops: TabStop[], cleared: number[], interval: number): Record<string, unknown> | null {
  const v: Record<string, unknown> = {};
  if (stops.length === 0 && basis.length > 0) v.clearAll = true;
  else {
    const set = stops.filter((t) => !basis.some((b) => same(b, t)));
    if (set.length) v.set = set;
    if (cleared.length) v.clear = cleared;
  }
  if (Math.abs(interval - defaultBasis) > 1e-4) v.default = interval;
  return Object.keys(v).length ? v : null;
}

export function readStops(rp: Record<string, unknown>): TabStop[] {
  return arr(rp.tabs)
    .map(obj)
    .filter((t) => str(t.align, "left") !== "clear" && Number.isFinite(num(t.pos) ?? NaN))
    .slice(0, MAX_STOPS)
    .map((t) => ({ pos: num(t.pos, 0)!, align: (str(t.align) || "left") as TabAlign, leader: (str(t.leader) || "none") as TabLeader }));
}

/** Word's stops: five alignments (Bar included) and five leaders. */
export const WORD_TABS_OPTIONS: TabsOptions = {
  aligns: [
    ["left", "Left"],
    ["center", "Center"],
    ["right", "Right"],
    ["decimal", "Decimal"],
    ["bar", "Bar"],
  ],
  leaders: [
    ["none", "1 None"],
    ["dot", "2 ……."],
    ["hyphen", "3 -------"],
    ["underscore", "4 ______"],
    ["middleDot", "5 ·······"],
  ],
  maxStops: MAX_STOPS,
  detail: (t) => (t.align === "left" ? undefined : t.align),
};

/** Word's Tabs dialog: `para.state` and `doc.settings` in, one `para.tabs` out; the style forms' child mode. */
export const docxTabs: TabsBinding = {
  options: WORD_TABS_OPTIONS,
  async load(editor, props) {
    const rp = props.initial ? obj(props.initial) : obj(await query(editor, "para.state"));
    const settings = obj(await query(editor, "doc.settings").catch(() => ({})));
    return { stops: readStops(rp), defaultTab: num(props.defaultTab ?? settings.defaultTab, 36) ?? 36 };
  },
  async ok({ editor, props, close, basis, defaultBasis, stops, cleared, interval }) {
    const onResult = props.onResult as ((v: unknown) => void) | undefined;
    if (onResult) return onResult({ tabs: stops, default: interval });
    const params = tabsParams(basis as TabStop[], defaultBasis, stops as TabStop[], cleared, interval);
    if (params) await editor.run("para.tabs", params);
    close();
  },
};

registerTabsDialog(docxRegistry, "tabs", docxTabs);
