// Design › Variants › Fonts › Customize Fonts… (`themeFonts`, the engine's request from
// `design.fonts {}` seeded with the theme's fonts): heading and body fonts, a name and a sample,
// saved with `design.fonts {major, minor, name}` (egui `theme_fonts_dialog`).
import { useState } from "react";
import { Combo, TextInput } from "@key/office-kit/dialogs/fields";
import { Columns, Field, Row, Section, Sheet } from "@key/office-kit/dialogs/Sheet";
import { str, useLoad } from "@key/office-kit/dialogs/engine";
import { loadFonts } from "@key/office-kit/ribbon/controls";
import type { DialogComponent } from "@key/office-kit/state/editor";
import { registerDialog } from "../../state/controller";
import { seedOf } from "./common";

const face = (f: string) => `"${f.replace(/"/g, "")}", var(--kx-font)`;

const ThemeFontsDialog: DialogComponent = ({ editor, props, close }) => {
  const seed = seedOf(props);
  const fonts = useLoad(() => loadFonts(editor), []);
  const [major, setMajor] = useState(str(seed.major) || "Aptos Display");
  const [minor, setMinor] = useState(str(seed.minor) || str(seed.major) || "Aptos");
  const [name, setName] = useState(str(seed.name) || "Custom 1");
  const list = fonts.data ?? [];
  const missing = !name.trim() ? "Enter a name." : !major.trim() ? "Choose a heading font." : !minor.trim() ? "Choose a body font." : null;
  return (
    <Sheet
      title="Create New Theme Fonts"
      width={560}
      okLabel="Save"
      okDisabled={!!missing}
      onOk={async () => {
        await editor.run("design.fonts", { name: name.trim(), major: major.trim(), minor: minor.trim() });
        close();
      }}
      close={close}
      name="themeFonts"
    >
      <Columns template="minmax(0, 1fr) 200px">
        <Section>
          <Field label="Heading font">
            <Combo value={major} onChange={setMajor} options={list} label="Heading font" />
          </Field>
          <Field label="Body font">
            <Combo value={minor} onChange={setMinor} options={list} label="Body font" />
          </Field>
        </Section>
        <Section title="Sample">
          <div className="kpx-dd-font-sample">
            <span style={{ fontFamily: face(major) }}>Heading</span>
            <span style={{ fontFamily: face(minor) }}>Body text body text body text. Body text body text.</span>
          </div>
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

registerDialog("themeFonts", ThemeFontsDialog);
