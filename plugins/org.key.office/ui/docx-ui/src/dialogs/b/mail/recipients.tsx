// Recipient List (egui mailings.rs): a typed table of recipients, Find in list, Filter and Sort.
// Also the recipient file pick (`ui.openRecipientList`) and the Select Recipients launcher.
import { useMemo, useState } from "react";
import type { DialogComponent, EditorController } from "../../../state/editor";
import { registerUiCommand } from "../../../state/editor";
import { arr, Btn, Check, Choice, dialog, engine, errorText, num, obj, Row, Section, Sheet, str, TextField, useAsync, type Option } from "../kit";
import { InlineIcon as Icon } from "@key/office-kit/icons";

/** The fields a new recipient list starts with. */
export const NEW_LIST_FIELDS = ["First Name", "Last Name", "Address", "City", "Postal Code"];

export const FILTER_OPS: Option<string>[] = [
  { value: "equal", label: "Equal to" },
  { value: "notEqual", label: "Not equal to" },
  { value: "less", label: "Less than" },
  { value: "greater", label: "Greater than" },
  { value: "lessOrEqual", label: "Less than or equal" },
  { value: "greaterOrEqual", label: "Greater than or equal" },
  { value: "blank", label: "Is blank" },
  { value: "notBlank", label: "Is not blank" },
  { value: "contains", label: "Contains" },
  { value: "notContains", label: "Does not contain" },
];
const takesValue = (op: string) => op !== "blank" && op !== "notBlank";

interface Rule {
  field: string;
  op: string;
  value: string;
  or: boolean;
}
type SortKey = [string, boolean];

const RECIPIENT_FILTERS = [{ name: "Recipient lists", extensions: ["csv", "tsv", "txt", "xlsx", "xls", "ods"] }];

/** Loads recipients; a workbook with several sheets asks which one first (Select Table). */
export async function loadRecipients(editor: EditorController, params: Record<string, unknown>): Promise<unknown> {
  const v = obj(await engine(editor, "mailings.recipients", params));
  if (v.chooseSheet === true) {
    const sheets = arr<string>(v.sheets).filter((s) => typeof s === "string");
    if (sheets.length) editor.openDialog("selectTable", { ...params, sheets });
  } else {
    editor.host.notify?.(`Recipients: ${num(v.records)}`, "info");
  }
  return v;
}

/** Mailings › Select Recipients › Use an Existing List…: pick a list file and load it. */
async function openRecipientList(editor: EditorController) {
  const path = await editor.host.files?.open({ filters: RECIPIENT_FILTERS });
  if (!path) return;
  try {
    await loadRecipients(editor, { path });
  } catch (e) {
    editor.host.notify?.(errorText(e), "error");
  }
}

// Each record's place in the merge (null: filtered out), as the engine's select_records orders them.
// View-only (the count and muted rows while editing); the engine applies the filter on OK.
function compareCells(a: string, b: string): number {
  const n = (s: string) => {
    const t = s.trim();
    if (!t) return null;
    const x = Number(t);
    return Number.isFinite(x) ? x : null;
  };
  const [x, y] = [n(a), n(b)];
  if (x != null && y != null) return x - y;
  if (x != null) return -1;
  if (y != null) return 1;
  const [p, q] = [a.trim().toLowerCase(), b.trim().toLowerCase()];
  return p < q ? -1 : p > q ? 1 : 0;
}
function holds(r: Rule, cell: string): boolean {
  const o = () => compareCells(cell, r.value);
  const c = cell.toLowerCase();
  const v = r.value.trim().toLowerCase();
  switch (r.op) {
    case "equal": return o() === 0;
    case "notEqual": return o() !== 0;
    case "less": return o() < 0;
    case "greater": return o() > 0;
    case "lessOrEqual": return o() <= 0;
    case "greaterOrEqual": return o() >= 0;
    case "blank": return !cell.trim();
    case "notBlank": return !!cell.trim();
    case "contains": return c.includes(v);
    case "notContains": return !c.includes(v);
  }
  return true;
}
const known = (fields: string[], f: string) => !!f.trim() && fields.some((h) => h.trim().toLowerCase() === f.trim().toLowerCase());
function mergeOrder(fields: string[], rows: string[][], rules: Rule[], sort: SortKey[]): (number | null)[] | null {
  const rs = rules.filter((r) => known(fields, r.field));
  const ks = sort.filter(([f]) => known(fields, f));
  if (!rs.length && !ks.length) return null;
  const col = (f: string) => fields.findIndex((h) => h.trim().toLowerCase() === f.trim().toLowerCase());
  const keep = (row: string[]) => {
    if (!rs.length) return true;
    let any = false;
    let all = true;
    rs.forEach((r, k) => {
      if (k > 0 && r.or) {
        any ||= all;
        all = true;
      }
      all = all && holds(r, row[col(r.field)] ?? "");
    });
    return any || all;
  };
  const out = rows.map((r, i) => [r, i] as const).filter(([r]) => keep(r)).map(([, i]) => i);
  if (ks.length) {
    out.sort((a, b) => {
      for (const [f, desc] of ks) {
        const c = col(f);
        const o = compareCells(rows[a]?.[c] ?? "", rows[b]?.[c] ?? "");
        if (o) return desc ? -o : o;
      }
      return 0;
    });
  }
  const order: (number | null)[] = rows.map(() => null);
  out.forEach((i, k) => (order[i] = k + 1));
  return order;
}

/** A typed recipient list ready for `mailings.recipients`; a string says what to fix. */
function recipientTable(fields: string[], rows: string[][]): { fields: string[]; rows: string[][] } | string {
  const f = fields.map((x) => x.trim());
  if (!f.length) return "Add at least one field.";
  if (f.some((x) => !x)) return "Every field needs a name.";
  if (new Set(f.map((x) => x.toLowerCase())).size !== f.length) return "Field names must be different.";
  const r = rows.filter((row) => row.some((c) => c.trim()));
  if (!r.length) return "Type at least one recipient.";
  return { fields: f, rows: r };
}

const RecipientList: DialogComponent = ({ editor, props, close }) => {
  const fresh = props?.fresh === true;
  const loaded = useAsync(async () => (fresh ? null : obj(await engine(editor, "mailings.editRecipients", {}))), []);
  if (loaded.loading) return <Sheet title="Recipient List" size="xl" onCancel={close}><div className="kdxb-loading">Loading…</div></Sheet>;
  const m = loaded.data;
  const headers = m ? arr<string>(m.headers) : [];
  const init = headers.length
    ? {
        fields: headers,
        rows: arr<string[]>(m!.rows).map((r) => arr<string>(r).map((c) => str(c))),
        rules: arr(m!.rules).map((x) => {
          const o = obj(x);
          return { field: str(o.field), op: str(o.op, "equal"), value: str(o.value), or: o.join === "or" };
        }),
        sort: arr(m!.sort).map((x) => [str(obj(x).field), obj(x).descending === true] as SortKey),
      }
    : { fields: NEW_LIST_FIELDS, rows: [NEW_LIST_FIELDS.map(() => "")], rules: [] as Rule[], sort: [] as SortKey[] };
  return <RecipientEditor editor={editor} close={close} init={init} />;
};

function RecipientEditor({ editor, close, init }: { editor: EditorController; close: () => void; init: { fields: string[]; rows: string[][]; rules: Rule[]; sort: SortKey[] } }) {
  const [fields, setFields] = useState(init.fields);
  const [rows, setRows] = useState(init.rows);
  const [rules, setRules] = useState<Rule[]>(init.rules);
  const [sort, setSort] = useState<SortKey[]>(() => [0, 1, 2].map((i) => init.sort[i] ?? ["", false]));
  const [showFilter, setShowFilter] = useState(init.rules.length > 0 || init.sort.length > 0);
  const [find, setFind] = useState("");
  const [onlyMerged, setOnlyMerged] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const order = useMemo(() => mergeOrder(fields, rows, rules, sort), [fields, rows, rules, sort]);
  const visible = useMemo(() => {
    const needle = find.trim().toLowerCase();
    return rows
      .map((r, i) => [r, i] as const)
      .filter(([r, i]) => (!onlyMerged || !order || order[i] != null) && (!needle || r.some((c) => c.toLowerCase().includes(needle))))
      .map(([, i]) => i);
  }, [rows, find, onlyMerged, order]);

  const setCell = (r: number, j: number, v: string) => setRows((rs) => rs.map((row, i) => (i === r ? row.map((c, k) => (k === j ? v : c)) : row)));
  const removeField = (j: number) => {
    if (fields.length <= 1) return;
    setFields((f) => f.filter((_, k) => k !== j));
    setRows((rs) => rs.map((row) => row.filter((_, k) => k !== j)));
  };
  const names = fields.map((f) => f.trim()).filter(Boolean);
  const fieldOpts: Option<string>[] = names.map((n) => ({ value: n, label: n }));

  const accept = async () => {
    const t = recipientTable(fields, rows);
    if (typeof t === "string") return setError(t);
    try {
      await loadRecipients(editor, t);
      const rs = rules.filter((r) => known(t.fields, r.field));
      const ks = sort.filter(([f]) => known(t.fields, f));
      if (rs.length || ks.length) {
        await engine(editor, "mailings.filterRecipients", {
          rules: rs.map((r, n) => ({ field: r.field, op: r.op, value: r.value, join: r.or && n > 0 ? "or" : "and" })),
          sort: ks.map(([field, descending]) => ({ field, descending })),
        });
      }
      close();
    } catch (e) {
      setError(errorText(e));
    }
  };

  const merged = order ? order.filter((x) => x != null).length : rows.length;
  return (
    <Sheet
      title="Recipient List"
      subtitle="Type the recipients, or load them from a file."
      size="xl"
      onCancel={close}
      onAccept={accept}
      error={error}
      start={
        <Btn onClick={() => (close(), void openRecipientList(editor))}>Use an Existing List…</Btn>
      }
    >
      <div className="kdxb-inline" style={{ margin: "8px 0" }}>
        <TextField value={find} onChange={setFind} placeholder="Find in list" type="search" style={{ maxWidth: 220 }} />
        <Check checked={onlyMerged && !!order} disabled={!order} onChange={setOnlyMerged} label="Show only records that will be merged" />
        <span className="kdxb-spacer" style={{ flex: 1 }} />
        {find.trim() && <span className="kdxb-faint">Matches: {visible.length}</span>}
      </div>
      <div className="kdxb-list" style={{ maxHeight: 300, overflow: "auto" }}>
        <table className="kdxb-table">
          <thead>
            <tr>
              <th style={{ width: 34 }}>#</th>
              {fields.map((f, j) => (
                <th key={j}>
                  <span className="kdxb-inline" style={{ flexWrap: "nowrap", gap: 4 }}>
                    <input
                      className="kdxb-input"
                      aria-label="Field name"
                      value={f}
                      onChange={(e) => setFields((fs) => fs.map((x, k) => (k === j ? e.target.value : x)))}
                      style={{ width: "100%", fontWeight: 600 }}
                    />
                    {fields.length > 1 && (
                      <Btn variant="ghost" size="small" aria-label="Remove field" title="Remove field" onClick={() => removeField(j)}><Icon name="close" size={12} /></Btn>
                    )}
                  </span>
                </th>
              ))}
              <th style={{ width: 28 }} />
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => {
              const place = order ? order[r] : r + 1;
              const muted = order != null && place == null;
              return (
                <tr key={r} style={muted ? { opacity: 0.45 } : undefined}>
                  <td className="kdxb-faint">{place ?? "–"}</td>
                  {fields.map((f, j) => (
                    <td key={j} style={{ maxWidth: "none" }}>
                      <input
                        className="kdxb-input"
                        aria-label={`${f}, record ${r + 1}`}
                        value={rows[r]?.[j] ?? ""}
                        onChange={(e) => setCell(r, j, e.target.value)}
                        style={{ width: "100%", background: "transparent", boxShadow: "none" }}
                      />
                    </td>
                  ))}
                  <td>
                    <Btn variant="ghost" size="small" aria-label="Remove recipient" title="Remove recipient" onClick={() => setRows((rs) => rs.filter((_, i) => i !== r))}><Icon name="close" size={12} /></Btn>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="kdxb-inline" style={{ marginTop: 8 }}>
        <Btn
          size="small"
          onClick={() => {
            setFind("");
            setOnlyMerged(false);
            setRows((rs) => [...rs, fields.map(() => "")]);
          }}
        >
          New Entry
        </Btn>
        <Btn size="small" onClick={() => (setFields((f) => [...f, ""]), setRows((rs) => rs.map((r) => [...r, ""])))}>Add Field</Btn>
        <Btn size="small" aria-pressed={showFilter} onClick={() => setShowFilter((s) => !s)}>
          {showFilter ? "Hide Filter and Sort" : "Filter and Sort…"}
        </Btn>
        <span style={{ flex: 1 }} />
        {order && <span className="kdxb-muted">{merged} of {rows.length} recipients will be merged.</span>}
      </div>
      {showFilter && (
        <>
          <Section title="Filter">
            {rules.length === 0 && <Row><span className="kdxb-faint">No conditions: every recipient is merged.</span></Row>}
            {rules.map((r, i) => (
              <Row key={i}>
                {i > 0 ? (
                  <Choice value={r.or ? "or" : "and"} options={[{ value: "and", label: "And" }, { value: "or", label: "Or" }]} onChange={(v) => setRules((rs) => rs.map((x, k) => (k === i ? { ...x, or: v === "or" } : x)))} />
                ) : (
                  <span className="kdxb-faint" style={{ width: 56 }}>Where</span>
                )}
                <Choice value={r.field} options={fieldOpts.length ? fieldOpts : [{ value: r.field, label: r.field || "(no fields)" }]} onChange={(v) => setRules((rs) => rs.map((x, k) => (k === i ? { ...x, field: v } : x)))} />
                <Choice value={r.op} options={FILTER_OPS} onChange={(v) => setRules((rs) => rs.map((x, k) => (k === i ? { ...x, op: v } : x)))} />
                <TextField value={r.value} disabled={!takesValue(r.op)} onChange={(v) => setRules((rs) => rs.map((x, k) => (k === i ? { ...x, value: v } : x)))} />
                <Btn variant="ghost" size="small" aria-label="Remove condition" onClick={() => setRules((rs) => rs.filter((_, k) => k !== i))}><Icon name="close" size={12} /></Btn>
              </Row>
            ))}
            <Row>
              <Btn size="small" disabled={!names.length || rules.length >= 64} onClick={() => setRules((rs) => [...rs, { field: names[0] ?? "", op: "equal", value: "", or: false }])}>Add Condition</Btn>
              <Btn size="small" onClick={() => (setRules([]), setSort([["", false], ["", false], ["", false]]))}>Clear All</Btn>
            </Row>
          </Section>
          <Section title="Sort">
            {sort.map(([f, desc], i) => (
              <Row key={i} label={i === 0 ? "Sort by" : "Then by"}>
                <Choice value={f} options={[{ value: "", label: "(none)" }, ...fieldOpts]} onChange={(v) => setSort((s) => s.map((x, k) => (k === i ? [v, x[1]] : x)))} />
                <Choice value={desc ? "d" : "a"} disabled={!f} options={[{ value: "a", label: "Ascending" }, { value: "d", label: "Descending" }]} onChange={(v) => setSort((s) => s.map((x, k) => (k === i ? [x[0], v === "d"] : x)))} />
              </Row>
            ))}
          </Section>
        </>
      )}
    </Sheet>
  );
}

const NewRecipientList: DialogComponent = (p) => <RecipientList {...p} props={{ ...p.props, fresh: true }} />;

const has = (params: unknown, ...keys: string[]) => keys.some((k) => params != null && (params as Record<string, unknown>)[k] != null);

dialog("recipientList", RecipientList, { "mailings.editRecipients": (p) => !has(p, "rows") });
dialog("newRecipientList", NewRecipientList);
registerUiCommand("ui.openRecipientList", (editor) => openRecipientList(editor));
// Select Recipients: without data the list to type; a file that is a workbook asks for its sheet.
registerUiCommand("mailings.recipients", async (editor, params) => {
  if (!has(params, "csv", "path", "data", "rows")) return editor.openDialog("recipientList");
  await loadRecipients(editor, obj(params));
});
