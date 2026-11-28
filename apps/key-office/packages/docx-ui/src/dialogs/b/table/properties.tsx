// Table Properties (egui forms.rs TableForm/TableProperties): table, row, column and cell settings;
// OK runs `table.properties` with only what changed.
import { useState } from "react";
import type { DialogComponent, EditorController } from "../../../state/editor";
import { bool, Check, Choice, dialog, engine, LengthField, noSettings, num, obj, Row, Section, Sheet, str, useAsync, useRun } from "../kit";

interface TableForm {
  widthOn: boolean;
  width: number;
  align: string;
  indent: number;
  rtl: boolean;
  rowHeightOn: boolean;
  rowHeight: number;
  rowExact: boolean;
  allowBreak: boolean;
  headerRow: boolean;
  columnWidth: number;
  cellWidthOn: boolean;
  cellWidth: number;
  valign: string;
}

/** The caret's table, row, column and cell as the dialog shows them. */
function read(props: Record<string, unknown>, textWidth: number): TableForm {
  const row = obj(props.row);
  const cell = obj(props.cell);
  const pct = num(props.widthPct, 0);
  const w = num(props.width, 0);
  const width = pct > 0 ? (textWidth * Math.min(pct, 100)) / 100 : w > 0 ? w : null;
  const rule = str(row.heightRule, "auto");
  return {
    widthOn: width != null,
    width: width ?? textWidth,
    align: ["center", "right"].includes(str(props.align)) ? str(props.align) : "left",
    indent: num(props.indent, 0),
    rtl: bool(props.bidiVisual),
    rowHeightOn: row.height != null && rule !== "auto",
    rowHeight: num(row.height, 18),
    rowExact: rule === "exact",
    allowBreak: !bool(row.cantSplit),
    headerRow: bool(row.header),
    columnWidth: num(props.columnWidth, 72),
    cellWidthOn: cell.width != null,
    cellWidth: num(cell.width, 72),
    valign: ["center", "bottom"].includes(str(cell.valign)) ? str(cell.valign) : "top",
  };
}

/** `table.properties` parameters for what differs from `basis`. */
function changes(f: TableForm, b: TableForm): Record<string, unknown> {
  const moved = (x: number, y: number) => Math.abs(x - y) > 1e-4;
  const v: Record<string, unknown> = {};
  if (f.widthOn !== b.widthOn || (f.widthOn && moved(f.width, b.width))) v.width = f.widthOn ? f.width : null;
  if (f.align !== b.align) v.align = f.align;
  if (moved(f.indent, b.indent)) v.indent = f.indent;
  if (f.rtl !== b.rtl) v.rtl = f.rtl;
  if (f.rowHeightOn !== b.rowHeightOn || (f.rowHeightOn && (moved(f.rowHeight, b.rowHeight) || f.rowExact !== b.rowExact))) {
    v.rowHeight = f.rowHeightOn ? f.rowHeight : null;
    v.rowHeightRule = f.rowExact ? "exact" : "atLeast";
  }
  if (f.allowBreak !== b.allowBreak) v.allowBreak = f.allowBreak;
  if (f.headerRow !== b.headerRow) v.headerRow = f.headerRow;
  if (moved(f.columnWidth, b.columnWidth)) v.columnWidth = f.columnWidth;
  if (f.cellWidthOn !== b.cellWidthOn || (f.cellWidthOn && moved(f.cellWidth, b.cellWidth))) v.cellWidth = f.cellWidthOn ? f.cellWidth : null;
  if (f.valign !== b.valign) v.valign = f.valign;
  return v;
}

const TableProperties: DialogComponent = ({ editor, close }) => {
  const data = useAsync(async () => {
    const [props, sect] = await Promise.all([engine(editor, "table.properties", {}), engine(editor, "layout.section").catch(() => ({}))]);
    const s = obj(sect);
    const tw = Math.max(18, num(s.pageW, 612) - num(s.marginLeft, 72) - num(s.marginRight, 72) - num(s.gutter, 0));
    return read(obj(props), tw);
  }, []);
  if (data.loading) return <Sheet title="Table Properties" onCancel={close}><div className="kdxb-loading">Loading…</div></Sheet>;
  if (!data.data) return <Sheet title="Table Properties" onCancel={close} error={data.error ?? "Put the cursor in a table first."}>{null}</Sheet>;
  return <TablePropertiesForm editor={editor} close={close} basis={data.data} />;
};

function TablePropertiesForm({ editor, close, basis }: { editor: EditorController; close: () => void; basis: TableForm }) {
  const [f, setF] = useState(basis);
  const set = <K extends keyof TableForm>(k: K, v: TableForm[K]) => setF((x) => ({ ...x, [k]: v }));
  const { run, error } = useRun(editor, close);
  const accept = () => {
    const c = changes(f, basis);
    if (!Object.keys(c).length) return close();
    return run("table.properties", c);
  };
  const MAX = 1584;
  return (
    <Sheet title="Table Properties" size="md" onCancel={close} onAccept={accept} error={error}>
      <Section title="Table">
        <Row label={<Check checked={f.widthOn} onChange={(v) => set("widthOn", v)} label="Preferred width" />}>
          <LengthField value={f.width} min={7.2} max={MAX} disabled={!f.widthOn} onChange={(v) => set("width", v)} />
        </Row>
        <Row label="Alignment">
          <Choice value={f.align} options={[{ value: "left", label: "Left" }, { value: "center", label: "Center" }, { value: "right", label: "Right" }]} onChange={(v) => set("align", v)} />
        </Row>
        <Row label="Indent from left" disabled={f.align !== "left"}>
          <LengthField value={f.indent} min={-792} max={MAX} disabled={f.align !== "left"} onChange={(v) => set("indent", v)} />
        </Row>
        <Row label="Table direction">
          <Choice value={f.rtl ? "rtl" : "ltr"} options={[{ value: "ltr", label: "Left-to-right" }, { value: "rtl", label: "Right-to-left" }]} onChange={(v) => set("rtl", v === "rtl")} />
        </Row>
      </Section>
      <Section title="Row">
        <Row label={<Check checked={f.rowHeightOn} onChange={(v) => set("rowHeightOn", v)} label="Specify height" />}>
          <LengthField value={f.rowHeight} min={1.44} max={MAX} disabled={!f.rowHeightOn} onChange={(v) => set("rowHeight", v)} />
          <Choice value={f.rowExact ? "exact" : "atLeast"} disabled={!f.rowHeightOn} options={[{ value: "atLeast", label: "At least" }, { value: "exact", label: "Exactly" }]} onChange={(v) => set("rowExact", v === "exact")} />
        </Row>
        <Row>
          <Check checked={f.allowBreak} onChange={(v) => set("allowBreak", v)} label="Allow row to break across pages" />
        </Row>
        <Row>
          <Check checked={f.headerRow} onChange={(v) => set("headerRow", v)} label="Repeat as header row at the top of each page" />
        </Row>
      </Section>
      <Section title="Column">
        <Row label="Preferred width">
          <LengthField value={f.columnWidth} min={7.2} max={MAX} onChange={(v) => set("columnWidth", v)} />
        </Row>
      </Section>
      <Section title="Cell">
        <Row label={<Check checked={f.cellWidthOn} onChange={(v) => set("cellWidthOn", v)} label="Preferred width" />}>
          <LengthField value={f.cellWidth} min={7.2} max={MAX} disabled={!f.cellWidthOn} onChange={(v) => set("cellWidth", v)} />
        </Row>
        <Row label="Vertical alignment">
          <Choice value={f.valign} options={[{ value: "top", label: "Top" }, { value: "center", label: "Center" }, { value: "bottom", label: "Bottom" }]} onChange={(v) => set("valign", v)} />
        </Row>
      </Section>
    </Sheet>
  );
}

dialog("tableProperties", TableProperties, { "table.properties": noSettings });
