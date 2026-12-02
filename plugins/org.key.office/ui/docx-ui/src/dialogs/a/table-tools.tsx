// Table Layout › Data and Merge dialogs: Formula (`tableFormula`), Sort (`tableSort`), Split Cells
// (`splitCells`), Convert Text to Table (`textToTable`) and Convert to Text (`tableToText`).
// Each OK runs its command (`table.formula`, `table.sort`, `table.split`, `table.fromText`, `table.toText`).
import { useEffect, useState } from "react";
import { registerDialog, type DialogComponent, type EditorController } from "../../state/editor";
import { arr, Field, Grid, MeasureInput, Note, NumberInput, query, Radios, Section, Select, Sheet, TextInput, useLoad } from "../shared";
import { inTable, readTable, type TableInfo } from "./layout-util";

export const FORMULA_FUNCTIONS = ["AVERAGE", "COUNT", "MAX", "MIN", "PRODUCT", "SUM"];

/** Whether a cell's text reads as a number ("1,234.5", "12 %", "€ 3"). */
export function isNumber(text: string): boolean {
  const t = text.trim().replace(/^[-+(]?\s*[$€£¥]?\s*/, "").replace(/\s*[%)$€£¥]?$/, "");
  return /^\d{1,3}([ ,.'  ]\d{3})*([.,]\d+)?$|^\d+([.,]\d+)?$/.test(t);
}

/** Word's guess: a number above the caret's cell sums ABOVE, else a number left of it sums LEFT. */
export function guessFormula(t: TableInfo | null): string {
  if (!t) return "=";
  const at = (r: number, c: number) => (r >= 0 && c >= 0 ? t.cells[r]?.[c] : undefined);
  const above = at(t.row - 1, t.col);
  if (above !== undefined && isNumber(above)) return "=SUM(ABOVE)";
  const left = at(t.row, t.col - 1);
  if (left !== undefined && isNumber(left)) return "=SUM(LEFT)";
  return "=";
}

/** Closes with a note when the caret isn't in a table. */
function useNeedsTable(editor: EditorController, close: () => void) {
  useEffect(() => {
    if (!inTable(editor)) {
      editor.host.notify?.("Put the caret in a table first.", "info");
      close();
    }
  }, [editor, close]);
}

const FormulaDialog: DialogComponent = ({ editor, close }) => {
  useNeedsTable(editor, close);
  const loaded = useLoad(() => readTable(editor), []);
  const [formula, setFormula] = useState<string | null>(null);
  const value = formula ?? (loaded.loading ? "" : guessFormula(loaded.data ?? null));
  const ready = value.trim().startsWith("=") && value.trim().length > 1;
  return (
    <Sheet
      title="Formula"
      width={420}
      onOk={async () => {
        await editor.run("table.formula", { formula: value.trim() });
        close();
      }}
      okDisabled={!ready}
      close={close}
      name="tableFormula"
    >
      <Section plain>
        <Field label="Formula">
          <TextInput value={value} onChange={setFormula} mono autoFocus />
        </Field>
        <Field label="Paste function">
          <Select value={null} options={FORMULA_FUNCTIONS} onChange={(name) => setFormula(value + name + "()")} label="Paste function" />
        </Field>
      </Section>
    </Sheet>
  );
};

const SortDialog: DialogComponent = ({ editor, close }) => {
  useNeedsTable(editor, close);
  const loaded = useLoad(() => readTable(editor), []);
  const [column, setColumn] = useState(0);
  const [descending, setDescending] = useState(false);
  const [header, setHeader] = useState<boolean | null>(null);
  const t = loaded.data ?? null;
  const headers = t?.cells[0]?.map((c) => c.trim()) ?? [""];
  const hasHeader = header ?? t?.headerRow ?? false;
  const columnLabel = (i: number) => (hasHeader && headers[i] ? headers[i] : `Column ${i + 1}`);
  return (
    <Sheet
      title="Sort"
      width={420}
      onOk={async () => {
        await editor.run("table.sort", { column, descending, header: hasHeader });
        close();
      }}
      okDisabled={loaded.loading}
      close={close}
      name="tableSort"
    >
      <Section title="Sort by">
        <div className="kdx-pad kdx-stack">
          <Select value={column} options={headers.map((_, i) => [i, columnLabel(i)] as [number, string])} onChange={setColumn} label="Sort by" width="100%" />
          <Radios
            row
            value={descending ? "descending" : "ascending"}
            onChange={(v) => setDescending(v === "descending")}
            options={[
              ["ascending", "Ascending"],
              ["descending", "Descending"],
            ]}
          />
        </div>
      </Section>
      <Section title="My list has">
        <div className="kdx-pad">
          <Radios
            row
            value={hasHeader ? "header" : "none"}
            onChange={(v) => setHeader(v === "header")}
            options={[
              ["header", "Header row"],
              ["none", "No header row"],
            ]}
          />
        </div>
      </Section>
      {!t && !loaded.loading && <Note>The table's columns couldn't be read; sorting uses the first column.</Note>}
    </Sheet>
  );
};

interface SplitForm {
  columns: number;
  rows: number;
  mergeFirst: boolean;
  several: boolean;
  cells: number;
  height: number;
  maxRows: number;
  defaultColumns: number;
}

/** The form as egui's `SplitCellsForm::read` builds it from the selection. */
export function splitForm(t: TableInfo | null): SplitForm {
  const s = t?.split ?? { targets: 1, rows: 1, perRow: 1, span: 1, height: 1 };
  const several = s.targets > 1 || s.span > 1;
  const maxRows = s.targets > 1 ? Math.min(63, Math.max(1, s.rows)) : 1;
  const defaultColumns = Math.min(63, Math.max(2, s.perRow * 2));
  return { columns: defaultColumns, rows: maxRows, mergeFirst: several, several, cells: Math.min(63 * 63, Math.max(1, s.targets)), height: Math.min(32767, Math.max(1, s.height)), maxRows, defaultColumns };
}

/** The error under Split Cells' fields, if any (egui `SplitCellsForm::check`). */
export function splitError(f: SplitForm): string | null {
  let limit: number;
  if (f.cells > 1 && f.mergeFirst) limit = f.maxRows;
  else if (f.cells <= 1 && f.height > 1) limit = f.height;
  else return null;
  if (f.rows > limit) return `The number must be between 1 and ${limit}.`;
  if (f.cells <= 1 && f.height > 1 && f.rows > 1 && f.height % f.rows !== 0) return `The number must be a divisor of ${f.height}.`;
  return null;
}

const SplitCellsDialog: DialogComponent = ({ editor, close }) => {
  useNeedsTable(editor, close);
  const loaded = useLoad(async () => splitForm(await readTable(editor)), []);
  const [edit, setEdit] = useState<SplitForm | null>(null);
  const f = edit ?? loaded.data;
  const set = (p: Partial<SplitForm>) => f && setEdit({ ...f, ...p });
  const error = f ? splitError(f) : null;
  const rowsOn = !!f && (f.cells <= 1 || f.mergeFirst);
  return (
    <Sheet
      title="Split Cells"
      width={380}
      onOk={async () => {
        if (f) await editor.run("table.split", { columns: f.columns, rows: f.rows, mergeFirst: f.several && f.mergeFirst });
        close();
      }}
      okDisabled={!f || !!error}
      close={close}
      name="splitCells"
    >
      {f && (
        <Section plain>
          <Grid cols={2}>
            <Field label="Number of columns">
              <NumberInput value={f.columns} min={1} max={63} decimals={0} onChange={(v) => v !== null && set({ columns: v })} />
            </Field>
            <Field label="Number of rows" disabled={!rowsOn}>
              <NumberInput value={f.rows} min={1} max={63} decimals={0} disabled={!rowsOn} onChange={(v) => v !== null && set({ rows: v })} />
            </Field>
          </Grid>
          <label className="kdx-check" data-disabled={!f.several || undefined}>
            <input
              type="checkbox"
              checked={f.mergeFirst}
              disabled={!f.several}
              onChange={(e) => {
                const merge = e.target.checked && f.several;
                set(merge ? { mergeFirst: true, columns: f.defaultColumns, rows: f.maxRows } : { mergeFirst: false, columns: 2, rows: 1 });
              }}
            />
            <span>Merge cells before split</span>
          </label>
          {error && <Note tone="error">{error}</Note>}
        </Section>
      )}
    </Sheet>
  );
};

type Separator = "paragraph" | "comma" | "tab" | "other";

/** Rows and columns Convert Text to Table makes of `lines` (engine `text_table_cells`). */
export function textTableCells(lines: string[], sep: string | null, columns: number | null): { rows: number; cols: number } {
  if (sep === null) {
    const cols = Math.min(63, Math.max(1, columns ?? 1));
    return { rows: Math.ceil(lines.length / cols), cols };
  }
  const cols = Math.max(1, columns ?? Math.max(1, ...lines.map((l) => l.split(sep).length)));
  let rows = 0;
  for (const l of lines) rows += Math.ceil(l.split(sep).length / Math.min(cols, 63));
  return { rows, cols };
}

const sepChar = (s: Separator, other: string) => (s === "comma" ? "," : s === "tab" ? "\t" : s === "other" ? [...other][0] ?? "-" : null);

/** The selected paragraphs' text: the host's `table.textLines`, else the selection's text by line. */
async function textLines(editor: EditorController): Promise<string[]> {
  try {
    const v = arr(await query(editor, "table.textLines"));
    if (v.length) return v.map((x) => (typeof x === "string" ? x : ""));
  } catch {
    /* fall back */
  }
  const text = editor.state.selection.text ?? "";
  return text.split(/\r\n|\r|\n|\u2029/).filter((l, i, all) => l !== "" || i < all.length - 1);
}

const TextToTableDialog: DialogComponent = ({ editor, close }) => {
  const loaded = useLoad(() => textLines(editor), []);
  const lines = loaded.data ?? [];
  const [separator, setSeparator] = useState<Separator | null>(null);
  const [other, setOther] = useState("-");
  const [columns, setColumns] = useState<number | null>(null);
  const [autofit, setAutofit] = useState<"initial" | "contents" | "window">("initial");
  const [width, setWidth] = useState(0);
  const sep: Separator = separator ?? (lines.some((l) => l.includes("\t")) ? "tab" : "paragraph");
  const ch = sepChar(sep, other);
  const guessed = textTableCells(lines, ch, null).cols;
  const cols = Math.min(63, Math.max(1, columns ?? guessed));
  const rows = textTableCells(lines, ch, cols).rows;
  // A new separator guesses the columns again.
  const pickSeparator = (s: Separator) => {
    setSeparator(s);
    setColumns(null);
  };
  return (
    <Sheet
      title="Convert Text to Table"
      width={440}
      onOk={async () => {
        const v: Record<string, unknown> = { separator: sep, columns: cols, autofit };
        if (sep === "other") v.char = other;
        if (autofit === "initial" && width > 0) v.width = width;
        await editor.run("table.fromText", v);
        close();
      }}
      okDisabled={loaded.loading || (sep === "other" && !other)}
      close={close}
      error={loaded.error}
      name="textToTable"
    >
      <Section title="Table size">
        <div className="kdx-pad">
          <Grid cols={2}>
            <Field label="Number of columns">
              <NumberInput value={cols} min={1} max={63} decimals={0} onChange={(v) => v !== null && setColumns(v)} />
            </Field>
            <Field label="Number of rows">
              <NumberInput value={rows} disabled onChange={() => {}} />
            </Field>
          </Grid>
        </div>
      </Section>
      <Section title="AutoFit behavior">
        <div className="kdx-pad kdx-stack">
          <Radios
            value={autofit}
            onChange={setAutofit}
            options={[
              ["initial", "Fixed column width:"],
              ["contents", "AutoFit to contents"],
              ["window", "AutoFit to window"],
            ]}
          />
          <MeasureInput value={width > 0 ? width : -1} auto="Auto" min={-1} max={22 * 72} disabled={autofit !== "initial"} onChange={(v) => setWidth(v === null || v < 0 ? 0 : v)} label="Column width" />
        </div>
      </Section>
      <Section title="Separate text at">
        <div className="kdx-pad kdx-inline">
          <Radios
            row
            value={sep}
            onChange={pickSeparator}
            options={[
              ["paragraph", "Paragraphs"],
              ["comma", "Commas"],
              ["tab", "Tabs"],
              ["other", "Other:"],
            ]}
          />
          <TextInput
            value={other}
            width={44}
            label="Other separator"
            onChange={(v) => {
              setOther([...v].slice(-1).join(""));
              setSeparator("other");
              setColumns(null);
            }}
          />
        </div>
      </Section>
    </Sheet>
  );
};

const TableToTextDialog: DialogComponent = ({ editor, close }) => {
  useNeedsTable(editor, close);
  const [separator, setSeparator] = useState<Separator>("tab");
  const [other, setOther] = useState("-");
  return (
    <Sheet
      title="Convert Table to Text"
      width={400}
      onOk={async () => {
        await editor.run("table.toText", separator === "other" ? { separator, char: other } : { separator });
        close();
      }}
      okDisabled={separator === "other" && !other}
      close={close}
      name="tableToText"
    >
      <Section title="Separate text with">
        <div className="kdx-pad kdx-stack">
          <Radios
            value={separator}
            onChange={setSeparator}
            options={[
              ["paragraph", "Paragraph marks"],
              ["tab", "Tabs"],
              ["comma", "Commas"],
              ["other", "Other:"],
            ]}
          />
          <TextInput
            value={other}
            width={44}
            label="Other separator"
            onChange={(v) => {
              setOther([...v].slice(-1).join(""));
              setSeparator("other");
            }}
          />
        </div>
      </Section>
    </Sheet>
  );
};

/** Insert Cells (Rows & Columns' launcher), Word's four choices: new cells before the selected
 *  ones with the row's cells moving right, or (as Word does for Shift cells down) entire rows
 *  above, or entire columns to the left (`table.insertCells`). */
const InsertCellsDialog: DialogComponent = ({ editor, close }) => {
  useNeedsTable(editor, close);
  const [shift, setShift] = useState<"right" | "down" | "row" | "column">("down");
  return (
    <Sheet
      title="Insert Cells"
      width={340}
      onOk={async () => {
        await editor.run("table.insertCells", { shift });
        close();
      }}
      close={close}
      name="insertCells"
    >
      <Section plain>
        <Radios
          value={shift}
          onChange={setShift}
          options={[
            ["right", "Shift cells right"],
            ["down", "Shift cells down"],
            ["row", "Insert entire row"],
            ["column", "Insert entire column"],
          ]}
        />
      </Section>
    </Sheet>
  );
};

registerDialog("insertCells", InsertCellsDialog);
registerDialog("tableFormula", FormulaDialog);
registerDialog("tableSort", SortDialog);
registerDialog("splitCells", SplitCellsDialog);
registerDialog("textToTable", TextToTableDialog);
registerDialog("tableToText", TableToTextDialog);
