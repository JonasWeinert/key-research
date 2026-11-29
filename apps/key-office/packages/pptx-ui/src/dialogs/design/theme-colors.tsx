// Design › Variants › Colors › Customize Colors… (`themeColors`, the engine's request from
// `design.colors {}` seeded with the theme's colours): twelve theme colours, a name and a preview,
// saved with `design.colors {colors, name}` (egui `theme_colors_dialog`).
import { useState } from "react";
import { ColorInput, normalizeHex } from "@key/office-kit/dialogs/color";
import { TextInput } from "@key/office-kit/dialogs/fields";
import { Button, Columns, Row, Section, Sheet } from "@key/office-kit/dialogs/Sheet";
import { obj, str } from "@key/office-kit/dialogs/engine";
import type { DialogComponent } from "@key/office-kit/state/editor";
import { registerDialog } from "../../state/controller";
import { seedOf } from "./common";

/** The scheme's slots in PowerPoint's order, with its names. */
export const COLOR_SLOTS: [string, string][] = [
  ["dk1", "Text/Background - Dark 1"],
  ["lt1", "Text/Background - Light 1"],
  ["dk2", "Text/Background - Dark 2"],
  ["lt2", "Text/Background - Light 2"],
  ["accent1", "Accent 1"],
  ["accent2", "Accent 2"],
  ["accent3", "Accent 3"],
  ["accent4", "Accent 4"],
  ["accent5", "Accent 5"],
  ["accent6", "Accent 6"],
  ["hlink", "Hyperlink"],
  ["folHlink", "Followed Hyperlink"],
];

/** The seed's colours as `#RRGGBB`, black where the engine sent none. */
export function seedColors(seed: Record<string, unknown>): Record<string, string> {
  const given = obj(seed.colors);
  return Object.fromEntries(COLOR_SLOTS.map(([k]) => [k, normalizeHex(str(given[k])) ?? "#000000"]));
}

/** The theme's colours drawn as PowerPoint's Sample: a dark and a light slide. */
function Sample({ c }: { c: Record<string, string> }) {
  const accents = ["accent1", "accent2", "accent3", "accent4", "accent5", "accent6"].map((k) => c[k]);
  const slide = (bg: string, fg: string, key: string) => (
    <div key={key} className="kpx-dd-theme-sample" style={{ background: bg, color: fg }}>
      <span className="kpx-dd-theme-sample-title">Text</span>
      <span className="kpx-dd-theme-sample-bars">
        {accents.map((a, i) => (
          <i key={i} style={{ background: a, height: `${40 + ((i * 13) % 50)}%` }} />
        ))}
      </span>
      <span className="kpx-dd-theme-sample-links">
        <u style={{ color: c.hlink }}>Hyperlink</u> <u style={{ color: c.folHlink }}>Hyperlink</u>
      </span>
    </div>
  );
  return <div className="kpx-dd-theme-samples">{[slide(c.lt1, c.dk1, "light"), slide(c.dk2, c.lt2, "dark")]}</div>;
}

const ThemeColorsDialog: DialogComponent = ({ editor, props, close }) => {
  const seed = seedOf(props);
  const [start] = useState(() => seedColors(seed));
  const [colors, setColors] = useState(start);
  const [name, setName] = useState(str(seed.name) || "Custom 1");
  return (
    <Sheet
      title="Create New Theme Colors"
      width={640}
      okLabel="Save"
      okDisabled={!name.trim()}
      onOk={async () => {
        await editor.run("design.colors", { name: name.trim(), colors });
        close();
      }}
      footerStart={<Button onClick={() => setColors(start)}>Reset</Button>}
      close={close}
      name="themeColors"
    >
      <Columns template="minmax(0, 1fr) 220px">
        <Section title="Theme colors">
          {COLOR_SLOTS.map(([k, label]) => (
            <Row key={k} label={label}>
              <ColorInput value={colors[k]} empty={null} label={label} onChange={(v) => setColors((c) => ({ ...c, [k]: normalizeHex(v) ?? c[k] }))} />
            </Row>
          ))}
        </Section>
        <Section title="Sample">
          <Sample c={colors} />
        </Section>
      </Columns>
      <Section>
        <Row label="Name">
          <TextInput value={name} onChange={setName} label="Name" />
        </Row>
      </Section>
    </Sheet>
  );
};

registerDialog("themeColors", ThemeColorsDialog);
