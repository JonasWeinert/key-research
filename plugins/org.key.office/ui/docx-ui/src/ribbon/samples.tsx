// Line samples drawn in menus: underline styles, outline weights and dashes, border styles.
// Drawn in the text colour (they show a line's form, not a document colour).
import type { ComponentType } from "react";
import { useEditor } from "../state/editor";
import { ColorPalette, type ColorPaletteProps } from "@key/office-kit/ribbon/colors";
import { dialog, item, sep, sub, type ComponentItem, type MenuItem } from "@key/office-kit/ribbon/model";
import { runCommand } from "@key/office-kit/ribbon/util";

const sample = (draw: (w: number) => React.ReactNode, w = 72): ComponentType =>
  function Sample() {
    return (
      <svg className="kr-sample" width={w} height="12" viewBox={`0 0 ${w} 12`} fill="none" stroke="currentColor" strokeLinecap="butt" aria-hidden>
        {draw(w)}
      </svg>
    );
  };

const UNDERLINES: [string, string, ComponentType][] = [
  ["single", "Single", sample((w) => <path d={`M0 6.5H${w}`} strokeWidth="1" />)],
  ["double", "Double", sample((w) => <path d={`M0 5H${w}M0 8H${w}`} strokeWidth="1" />)],
  ["thick", "Thick", sample((w) => <path d={`M0 6.5H${w}`} strokeWidth="2.4" />)],
  ["dotted", "Dotted", sample((w) => <path d={`M0.5 6.5H${w}`} strokeWidth="1.4" strokeDasharray="1.4 2" />)],
  ["dash", "Dashed", sample((w) => <path d={`M0 6.5H${w}`} strokeWidth="1.2" strokeDasharray="5 3" />)],
  ["dotDash", "Dot-dash", sample((w) => <path d={`M0 6.5H${w}`} strokeWidth="1.2" strokeDasharray="6 2.5 1.4 2.5" />)],
  ["dotDotDash", "Dot-dot-dash", sample((w) => <path d={`M0 6.5H${w}`} strokeWidth="1.2" strokeDasharray="6 2.5 1.4 2.5 1.4 2.5" />)],
  ["wave", "Wave", sample((w) => <path d={Array.from({ length: Math.ceil(w / 6) }, (_, i) => `${i ? "" : "M0 6.5"}Q${i * 6 + 1.5} ${i % 2 ? 9.5 : 3.5} ${i * 6 + 3} 6.5T${i * 6 + 6} 6.5`).join("")} strokeWidth="1.1" />)],
];

export const underlineItems: MenuItem[] = [
  ...UNDERLINES.map(([style, label, S]) => item("format.underline", undefined, { style }, { sample: S, tip: label, checked: (s) => s.format.underline === style, preview: true })),
  item("format.wordUnderline", "Words Only"),
  item("format.underline", "None", { value: false }),
  sep,
  item("format.fontDialog", "More Underlines…"),
  sub("Underline Color", [item("format.underlineColor", "Automatic", { color: "auto" }), paletteItem("format.underlineColor", "underlineColor", (c) => ({ color: c ?? "auto" }))]),
];

export const WEIGHTS = [0.25, 0.5, 0.75, 1, 1.5, 2.25, 3, 4.5, 6];
export const weightItems = (cmd: string, params: (w: number) => unknown): MenuItem[] =>
  WEIGHTS.map((w) => item(cmd, `${w} pt`, params(w), { sample: sample((x) => <path d={`M0 6H${x}`} strokeWidth={Math.max(0.5, w)} />, 56) }));

const DASHES: [string, string, string][] = [
  ["solid", "Solid", ""], ["sysDot", "Round Dot", "1 2"], ["sysDash", "Square Dot", "2 2"], ["dash", "Dash", "5 3"],
  ["dashDot", "Dash Dot", "5 2 1.5 2"], ["lgDash", "Long Dash", "9 3"], ["lgDashDot", "Long Dash Dot", "9 2 1.5 2"], ["lgDashDotDot", "Long Dash Dot Dot", "9 2 1.5 2 1.5 2"],
];
export const dashItems = (cmd: string): MenuItem[] =>
  DASHES.map(([dash, label, pattern]) => item(cmd, label, { dash }, { sample: sample((x) => <path d={`M0 6H${x}`} strokeWidth="1.4" strokeDasharray={pattern || undefined} />, 56) }));

export const pageBorderItems: MenuItem[] = [
  item("design.pageBorders", "Box", { kind: "box" }),
  item("design.pageBorders", "No Border", { kind: "none" }),
  sep,
  dialog("pageBorders", "Borders and Shading…"),
];

/** A colour palette as a menu row: picking a colour runs `cmd` with `apply(colour)`. */
export function paletteItem(cmd: string, key: string, apply: (c: string | null) => unknown, o: Partial<ColorPaletteProps> = {}): ComponentItem {
  return {
    kind: "component",
    component: function Palette({ close }: { close: () => void }) {
      const editor = useEditor();
      return (
        <ColorPalette
          remember={key}
          {...o}
          onPreview={(c) => void (c === undefined ? editor.preview(null) : editor.preview(cmd, apply(c))).catch(() => {})}
          onPick={(c) => {
            close();
            void runCommand(editor, cmd, apply(c));
          }}
        />
      );
    },
  };
}
