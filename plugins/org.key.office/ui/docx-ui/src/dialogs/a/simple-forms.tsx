// The one-field dialogs: Rename Document (`renameDocument`), Insert Table (`insertTable`), Custom
// Watermark (`watermark`), Field Code / Edit Field Code (`fieldCode`, `editFieldCode`) and Cell
// Margins (`tableCellMargins`). OK runs the command; a refusal shows in the sheet.
import { useEffect, useState } from "react";
import { registerDialog, type DialogComponent } from "../../state/editor";
import { arr, bareHex, ColorInput, Combo, Field, Grid, MeasureInput, Note, NumberInput, obj, query, Radios, Row, Section, Sheet, str, TextInput, useLoad } from "../shared";
import { inTable, readSettings, readTable, rgbHex } from "./layout-util";

/** The document's name without its extension. */
export const titleStem = (title: string) => title.replace(/\.(docx|docm|dotx|dotm|doc|odt|rtf|md|txt|html?)$/i, "");

const RenameDialog: DialogComponent = ({ editor, close }) => {
  const stem = titleStem(editor.state.title);
  const [name, setName] = useState(stem);
  return (
    <Sheet
      title="Rename Document"
      width={420}
      okLabel="Rename"
      okDisabled={!name.trim()}
      onOk={async () => {
        const n = name.trim();
        // An unsaved document would otherwise take a default name from `file.rename`.
        if (n !== stem) await editor.run("file.rename", { name: n });
        close();
      }}
      close={close}
      name="renameDocument"
    >
      <Field label="Document name">
        <TextInput value={name} onChange={(v) => setName(v.slice(0, 200))} autoFocus />
      </Field>
    </Sheet>
  );
};

const InsertTableDialog: DialogComponent = ({ editor, props, close }) => {
  const [cols, setCols] = useState<number>(typeof props?.cols === "number" ? props.cols : 5);
  const [rows, setRows] = useState<number>(typeof props?.rows === "number" ? props.rows : 2);
  return (
    <Sheet
      title="Insert Table"
      width={360}
      onOk={async () => {
        await editor.run("insert.table", { rows, cols });
        close();
      }}
      close={close}
      name="insertTable"
    >
      <Section title="Table size">
        <div className="kdx-pad">
          <Grid cols={2}>
            <Field label="Number of columns">
              <NumberInput value={cols} min={1} max={63} decimals={0} onChange={(v) => v !== null && setCols(v)} />
            </Field>
            <Field label="Number of rows">
              <NumberInput value={rows} min={1} max={1000} decimals={0} onChange={(v) => v !== null && setRows(v)} />
            </Field>
          </Grid>
        </div>
      </Section>
    </Sheet>
  );
};

const WATERMARK_TEXTS = ["ASAP", "CONFIDENTIAL", "COPY", "DO NOT COPY", "DRAFT", "ORIGINAL", "PERSONAL", "SAMPLE", "TOP SECRET", "URGENT"];

const WatermarkDialog: DialogComponent = ({ editor, close }) => {
  const loaded = useLoad(async () => {
    const w = obj((await readSettings(editor)).watermark);
    const has = typeof w.text === "string" && w.text !== "";
    return { kind: "text", text: has ? str(w.text) : "CONFIDENTIAL", diagonal: w.diagonal !== false, color: rgbHex(w.color) ?? "#C0C0C0", had: has };
  }, []);
  const [edit, setEdit] = useState<{ kind: string; text: string; diagonal: boolean; color: string; had: boolean } | null>(null);
  const f = edit ?? loaded.data;
  const set = (p: Partial<NonNullable<typeof f>>) => f && setEdit({ ...f, ...p });
  const remove = f?.kind === "none";
  return (
    <Sheet
      title="Custom Watermark"
      width={460}
      onOk={async () => {
        if (!f) return close();
        if (remove) {
          if (f.had) await editor.run("design.watermark", { remove: true });
        } else {
          const params: Record<string, unknown> = { text: f.text, diagonal: f.diagonal };
          if (f.color.startsWith("#")) params.color = bareHex(f.color);
          await editor.run("design.watermark", params);
        }
        close();
      }}
      okDisabled={!f || (!remove && !f.text.trim())}
      close={close}
      error={loaded.error}
      name="watermark"
    >
      {f && (
        <>
          <Section plain>
            <Radios
              row
              value={f.kind}
              onChange={(kind) => set({ kind })}
              options={[
                ["none", "No watermark"],
                ["text", "Text watermark"],
              ]}
            />
          </Section>
          <Section title="Text watermark">
            <div className="kdx-pad">
              <Field label="Text" disabled={remove}>
                <Combo value={f.text} options={WATERMARK_TEXTS} disabled={remove} onChange={(text) => set({ text: text.slice(0, 200) })} label="Text" />
              </Field>
            </div>
            <Row label="Color" disabled={remove}>
              <ColorInput value={f.color} empty={null} disabled={remove} onChange={(color) => set({ color })} label="Color" />
            </Row>
            <Row label="Layout" disabled={remove}>
              <Radios
                row
                disabled={remove}
                value={f.diagonal ? "diagonal" : "horizontal"}
                onChange={(v) => set({ diagonal: v === "diagonal" })}
                options={[
                  ["diagonal", "Diagonal"],
                  ["horizontal", "Horizontal"],
                ]}
              />
            </Row>
          </Section>
        </>
      )}
    </Sheet>
  );
};

/** Field Code (`fieldCode`) inserts a field; Edit Field Code (`editFieldCode`) changes the selected one's code. */
function fieldCodeDialog(edit: boolean): DialogComponent {
  return function FieldCodeDialog({ editor, close }) {
    const loaded = useLoad(async () => {
      if (!edit) return "";
      const fields = arr(await query(editor, "fields.selected"));
      return fields.length ? str(obj(fields[0]).instr) : null;
    }, []);
    const [code, setCode] = useState<string | null>(null);
    useEffect(() => {
      if (edit && !loaded.loading && loaded.data === null) {
        editor.host.notify?.("Select a field first.", "info");
        close();
      }
    }, [loaded.loading, loaded.data, editor, close]);
    const value = code ?? loaded.data ?? "";
    return (
      <Sheet
        title={edit ? "Edit Field Code" : "Field Code"}
        width={480}
        okDisabled={!value.trim() || loaded.loading}
        onOk={async () => {
          const c = value.trim();
          if (c) await editor.run(edit ? "fields.setCode" : "insert.field", edit ? { code: c } : { instr: c });
          close();
        }}
        close={close}
        error={loaded.error}
        name={edit ? "editFieldCode" : "fieldCode"}
      >
        <Field label="Field codes">
          <TextInput value={value} onChange={setCode} mono autoFocus />
        </Field>
        <Note>PAGE · NUMPAGES · DATE \@ "MMMM d, yyyy" · AUTHOR · TITLE · SEQ Figure</Note>
      </Sheet>
    );
  };
}

const SIDES = ["top", "left", "bottom", "right"] as const;

const CellMarginsDialog: DialogComponent = ({ editor, close }) => {
  const loaded = useLoad(() => readTable(editor), []);
  useEffect(() => {
    if (!inTable(editor)) {
      editor.host.notify?.("Put the caret in a table first.", "info");
      close();
    }
  }, [editor, close]);
  const start = loaded.data?.cellMargins ?? ([0, 5.4, 0, 5.4] as [number, number, number, number]);
  const [edit, setEdit] = useState<number[] | null>(null);
  const m = edit ?? start.map((v) => Math.min(144, Math.max(0, Number.isFinite(v) ? v : 0)));
  const label = { top: "Top", left: "Left", bottom: "Bottom", right: "Right" };
  return (
    <Sheet
      title="Cell Margins"
      width={380}
      okDisabled={loaded.loading}
      onOk={async () => {
        // A confirm with nothing moved changes nothing.
        if (m.some((v, i) => Math.abs(v - start[i]) > 1e-4)) await editor.run("table.cellMargins", { top: m[0], left: m[1], bottom: m[2], right: m[3] });
        close();
      }}
      close={close}
      name="tableCellMargins"
    >
      <Section title="Default cell margins">
        <div className="kdx-pad">
          <Grid cols={2}>
            {SIDES.map((side, i) => (
              <Field key={side} label={label[side]}>
                <MeasureInput value={m[i]} min={0} max={144} onChange={(v) => v !== null && setEdit(m.map((x, j) => (j === i ? v : x)))} label={label[side]} />
              </Field>
            ))}
          </Grid>
        </div>
      </Section>
    </Sheet>
  );
};

registerDialog("renameDocument", RenameDialog);
registerDialog("insertTable", InsertTableDialog);
registerDialog("watermark", WatermarkDialog);
registerDialog("fieldCode", fieldCodeDialog(false));
registerDialog("editFieldCode", fieldCodeDialog(true));
registerDialog("tableCellMargins", CellMarginsDialog);
