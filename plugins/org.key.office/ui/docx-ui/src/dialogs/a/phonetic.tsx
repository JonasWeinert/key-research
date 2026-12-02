// Phonetic Guide (Home › Font): ruby text over the selected text. Port of egui's dialogs/phonetic.rs;
// OK runs `format.phonetic {ruby, align, size, offset}`, Remove runs it with `ruby: null`.
import { useEffect, useState } from "react";
import { registerDialog, type DialogComponent, type EditorController } from "../../state/editor";
import { bool, Field, Grid, num, NumberInput, obj, Preview, query, Section, Select, Sheet, str, TextInput } from "../shared";
import { runForValue } from "./insert-util";

const ALIGNS: [string, string][] = [
  ["center", "Center"],
  ["distributeLetter", "Distribute letters"],
  ["distributeSpace", "Distribute spacing"],
  ["left", "Left"],
  ["right", "Right"],
  ["rightVertical", "Right (vertical)"],
];

interface Form {
  base: string;
  ruby: string;
  align: string;
  size: number | null;
  offset: number | null;
  existing: boolean;
}

async function readState(editor: EditorController): Promise<Record<string, unknown>> {
  // Host query (expected) for engine `phonetic::state`; else `format.phonetic` without `ruby`
  // returns the same state (its patch, which only asks to open this dialog, is dropped).
  try {
    return obj(await query(editor, "phonetic.state"));
  } catch {
    return obj(await runForValue(editor, "format.phonetic", {}));
  }
}

const PhoneticDialog: DialogComponent = ({ editor, close }) => {
  const [f, setF] = useState<Form | null>(null);
  useEffect(() => {
    let live = true;
    readState(editor)
      .catch(() => ({}))
      .then((v: Record<string, unknown>) => {
        if (!live) return;
        setF({ base: str(v.base, editor.state.selection.text ?? ""), ruby: str(v.ruby), align: str(v.align) || "center", size: num(v.size, 6), offset: num(v.offset, 0), existing: bool(v.existing) });
      });
    return () => {
      live = false;
    };
  }, [editor]);
  const set = (p: Partial<Form>) => setF((x) => (x ? { ...x, ...p } : x));
  const ok = async () => {
    if (!f) return;
    // As Word: no ruby text over text without a guide leaves it alone.
    if (f.ruby.trim() || f.existing) await editor.run("format.phonetic", { ruby: f.ruby, align: f.align || "center", size: f.size ?? 12, offset: f.offset ?? 0 });
    close();
  };
  return (
    <Sheet
      title="Phonetic Guide"
      width={460}
      onOk={ok}
      okDisabled={!f}
      close={close}
      name="phonetic"
      footerStart={
        f?.existing && (
          <button
            type="button"
            className="kdx-button"
            data-variant="danger"
            onClick={async () => {
              await editor.run("format.phonetic", { ruby: null });
              close();
            }}
          >
            Remove
          </button>
        )
      }
    >
      {f && (
        <>
          <Section>
            <div className="kdx-pad">
              <Grid cols={2}>
                <Field label="Base text">
                  <TextInput value={f.base} onChange={() => {}} label="Base text" />
                </Field>
                <Field label="Ruby text">
                  <TextInput value={f.ruby} onChange={(v) => set({ ruby: v })} label="Ruby text" autoFocus />
                </Field>
                <Field label="Alignment">
                  <Select value={f.align} options={ALIGNS} onChange={(v) => set({ align: v })} label="Alignment" />
                </Field>
                <Grid cols={2}>
                  <Field label="Offset">
                    <NumberInput value={f.offset} onChange={(v) => set({ offset: v })} min={-100} max={100} step={1} suffix="pt" label="Offset" />
                  </Field>
                  <Field label="Size">
                    <NumberInput value={f.size} onChange={(v) => set({ size: v })} min={1} max={200} step={1} suffix="pt" label="Size" />
                  </Field>
                </Grid>
              </Grid>
            </div>
          </Section>
          <Section title="Preview">
            <Preview height={80}>
              <ruby style={{ fontSize: 22, rubyAlign: f.align === "center" ? "center" : f.align.startsWith("distribute") ? "space-around" : "start" } as React.CSSProperties}>
                {f.base || " "}
                <rt style={{ fontSize: Math.max(8, Math.min(20, (f.size ?? 6) * 1.6)), transform: f.offset ? `translateY(${-f.offset}px)` : undefined }}>{f.ruby}</rt>
              </ruby>
            </Preview>
          </Section>
        </>
      )}
    </Sheet>
  );
};

registerDialog("phonetic", PhoneticDialog);
