// Mail-merge dialogs (egui merge_dialogs.rs): Insert Merge Field, Select Table, Find Recipient,
// Merge Records / Merge to Printer, If…Then…Else / Skip Record If, Match Fields, Check for Errors.
import { useState } from "react";
import type { DialogComponent, EditorController } from "../../../state/editor";
import { registerUiCommand } from "../../../state/editor";
import { arr, Check, Choice, dialog, engine, errorText, ListBox, num, NumField, obj, Radios, Row, Section, Sheet, str, TextField, useAsync, useRun } from "../kit";
import { loadRecipients } from "./recipients";

/** The address parts Match Fields lists, with their keys in `mailings.matchFields`' `address`. */
export const ADDRESS_PARTS: [string, string][] = [
  ["Courtesy Title", "title"],
  ["First Name", "firstName"],
  ["Last Name", "lastName"],
  ["Company", "company"],
  ["Address", "address"],
  ["City", "city"],
  ["State", "state"],
  ["Postal Code", "postal"],
  ["Country", "country"],
];

/** The recipient list's fields and record count. */
function useMerge(editor: EditorController, deps: unknown[] = []) {
  return useAsync(async () => {
    const m = obj(await engine(editor, "mailings.editRecipients", {}));
    return { headers: arr<string>(m.headers), records: num(m.records), total: arr(m.rows).length };
  }, deps);
}

// ── Insert Merge Field (modeless in Word; here it stays open after Insert) ─────
const InsertMergeField: DialogComponent = ({ editor, close }) => {
  const rev = editor.state.rev;
  const merge = useMerge(editor, [rev]);
  const fields = merge.data?.headers ?? [];
  const [field, setField] = useState<string | null>(null);
  const current = field ?? fields[0] ?? "";
  const { run, error } = useRun(editor, close);
  const insert = () => run("mailings.insertField", { field: current.trim() }, true);
  return (
    <Sheet title="Insert Merge Field" size="sm" onCancel={close} cancelLabel="Close" onAccept={insert} acceptLabel="Insert" acceptDisabled={!current.trim()} error={error}>
      {fields.length ? (
        <Section title="Fields">
          <ListBox items={fields.map((f) => ({ key: f, label: f }))} value={current} onChange={setField} onActivate={(f) => run("mailings.insertField", { field: f }, true)} height={180} label="Fields" />
        </Section>
      ) : (
        <p className="kdxb-note">Select recipients first to choose from their fields.</p>
      )}
      <Section>
        <Row label="Field">
          <TextField value={current} onChange={setField} />
        </Row>
      </Section>
    </Sheet>
  );
};

// ── Select Table ───────────────────────────────────────────────────────────
const SelectTable: DialogComponent = ({ editor, props, close }) => {
  const sheets = arr<string>(props?.sheets).filter((s) => typeof s === "string");
  const [selected, setSelected] = useState(0);
  const [headers, setHeaders] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const load = async (at = selected) => {
    const params: Record<string, unknown> = { ...(props ?? {}) };
    delete params.sheets;
    try {
      await loadRecipients(editor, { ...params, sheet: at + 1, headers });
      close();
    } catch (e) {
      setError(errorText(e));
    }
  };
  return (
    <Sheet title="Select Table" subtitle="Choose the sheet that holds the recipients." size="sm" onCancel={close} onAccept={() => load()} error={error}>
      <Section title="Sheets">
        <ListBox items={sheets.map((s, i) => ({ key: i, label: s }))} value={selected} onChange={setSelected} onActivate={(i) => load(i)} height={160} label="Sheets" />
      </Section>
      <Section>
        <Row>
          <Check checked={headers} onChange={setHeaders} label="First row of data contains column headers" />
        </Row>
      </Section>
    </Sheet>
  );
};

// ── Find Recipient ─────────────────────────────────────────────────────────
const FindRecipient: DialogComponent = ({ editor, close }) => {
  const [text, setText] = useState("");
  const { run, error } = useRun(editor, close);
  return (
    <Sheet title="Find Recipient" size="sm" onCancel={close} onAccept={() => run("mailings.findRecipient", { text: text.trim() })} acceptLabel="Find" acceptDisabled={!text.trim()} error={error}>
      <Section>
        <Row label="Find">
          <TextField value={text} onChange={setText} data-autofocus />
        </Row>
      </Section>
    </Sheet>
  );
};

// ── Merge Records / Merge to Printer ───────────────────────────────────────
function mergeRecords(print: boolean): DialogComponent {
  return ({ editor, close }) => {
    const merge = useMerge(editor);
    const last = merge.data?.records ?? 1;
    const [choice, setChoice] = useState<0 | 1 | 2>(0);
    const [from, setFrom] = useState(1);
    const [to, setTo] = useState<number | null>(null);
    const { run, error } = useRun(editor, close);
    const upTo = to ?? last;
    const params = choice === 0 ? { records: "all" } : choice === 1 ? { records: "current" } : { from: Math.round(from), to: Math.round(upTo) };
    const range = choice !== 2 || (from >= 1 && upTo >= from && upTo <= Math.max(last, 1));
    return (
      <Sheet
        title={print ? "Merge to Printer" : "Merge to New Document"}
        size="sm"
        onCancel={close}
        onAccept={() => run(print ? "mailings.printDocuments" : "mailings.finish", params)}
        acceptLabel={print ? "Print" : "OK"}
        acceptDisabled={!range}
        error={error ?? (range ? null : `Enter records from 1 to ${last}.`)}
      >
        <Section title="Merge records">
          <Row>
            <Radios value={choice} onChange={setChoice} options={[{ value: 0, label: "All" }, { value: 1, label: "Current record" }, { value: 2, label: "From" }]} />
          </Row>
          <Row label="From" disabled={choice !== 2}>
            <NumField value={from} min={1} max={last} digits={0} onChange={(v) => (setFrom(v), setChoice(2))} />
            <span className="kdxb-muted">To</span>
            <NumField value={upTo} min={1} max={last} digits={0} onChange={(v) => (setTo(v), setChoice(2))} />
          </Row>
        </Section>
      </Sheet>
    );
  };
}

// ── Rules: If…Then…Else / Skip Record If ───────────────────────────────────
function mergeRule(skip: boolean): DialogComponent {
  return ({ editor, props, close }) => {
    // Skip Record If and Next Record If share the form; `rule` tells them apart.
    const next = skip && str(obj(props).rule).toUpperCase() === "NEXTIF";
    const merge = useMerge(editor);
    const fields = merge.data?.headers ?? [];
    const [field, setField] = useState<string | null>(null);
    const [value, setValue] = useState("");
    const [then, setThen] = useState("");
    const [els, setEls] = useState("");
    const { run, error } = useRun(editor, close);
    const f = (field ?? fields[0] ?? "").trim();
    const params = skip ? { rule: next ? "NEXTIF" : "SKIPIF", field: f, value } : { rule: "IF", field: f, value, then, else: els };
    return (
      <Sheet
        title={next ? "Next Record If" : skip ? "Skip Record If" : "If…Then…Else"}
        subtitle={next ? "Go on to the next recipient in this document when a field has this value." : skip ? "Leave a recipient out of the merge when a field has this value." : "Insert one text or another, depending on a field's value."}
        size="md"
        onCancel={close}
        onAccept={() => run("mailings.rules", params)}
        acceptDisabled={!f}
        error={error}
      >
        <Section title="If">
          <Row label="Field name">
            {fields.length ? <Choice value={f} options={fields.map((x) => ({ value: x, label: x }))} onChange={setField} /> : <TextField value={field ?? ""} onChange={setField} />}
          </Row>
          <Row label="Comparison">
            <span className="kdxb-muted">Equal to</span>
          </Row>
          <Row label="Compare to">
            <TextField value={value} onChange={setValue} />
          </Row>
        </Section>
        {!skip && (
          <>
            <Section title="Insert this text">
              <Row>
                <TextField value={then} onChange={setThen} />
              </Row>
            </Section>
            <Section title="Otherwise insert this text">
              <Row>
                <TextField value={els} onChange={setEls} />
              </Row>
            </Section>
          </>
        )}
      </Sheet>
    );
  };
}

// ── Match Fields and Check for Errors (show the command's result) ──────────
const MatchFields: DialogComponent = ({ props, close }) => {
  const fields = arr<string>(props?.fields);
  const address = obj(props?.address);
  return (
    <Sheet title="Match Fields" size="md" onCancel={close} cancelLabel="Close">
      {fields.length === 0 ? (
        <p className="kdxb-note">Select recipients first to match their fields.</p>
      ) : (
        <Section title="Required for Address Block and Greeting Line" note="The recipient-list field that fills each part of an address block and greeting line.">
          {ADDRESS_PARTS.map(([label, key]) => (
            <Row key={key} label={label}>
              {typeof address[key] === "string" ? <span>{str(address[key])}</span> : <span className="kdxb-faint">(not matched)</span>}
            </Row>
          ))}
        </Section>
      )}
    </Sheet>
  );
};

const CheckErrors: DialogComponent = ({ editor, props, close }) => {
  const unknown = arr<string>(props?.unknownFields).filter((x) => typeof x === "string");
  const records = num(props?.records);
  const text = [unknown.length ? "These merge fields aren't in the recipient list:" : "No errors found: every merge field is in the recipient list.", ...unknown, `Recipients: ${records}`].join("\n");
  return (
    <Sheet
      title="Check for Errors"
      size="sm"
      onCancel={close}
      cancelLabel="Close"
      start={<button className="kdxb-btn" onClick={() => void navigator.clipboard?.writeText(text).then(() => editor.host.notify?.("Copied", "info"))}>Copy</button>}
    >
      <Section pad>
        <p style={{ margin: 0 }}>{unknown.length ? "These merge fields aren't in the recipient list:" : "No errors found: every merge field is in the recipient list."}</p>
        {unknown.length > 0 && (
          <ul style={{ margin: "8px 0 0", paddingLeft: 18, color: "var(--kx-red)" }}>
            {unknown.map((f) => <li key={f}>{f}</li>)}
          </ul>
        )}
      </Section>
      <p className="kdxb-note">Recipients: {records}</p>
    </Sheet>
  );
};

const has = (params: unknown, ...keys: string[]) => keys.some((k) => params != null && (params as Record<string, unknown>)[k] != null);

dialog("insertMergeField", InsertMergeField, { "mailings.insertField": (p) => !has(p, "field") });
dialog("selectTable", SelectTable);
dialog("findRecipient", FindRecipient, { "mailings.findRecipient": (p) => !has(p, "text") });
dialog("mergeRecords", mergeRecords(false), { "mailings.finish": (p) => !has(p, "path", "records", "from", "to") });
dialog("printRecords", mergeRecords(true), { "mailings.printDocuments": (p) => !has(p, "records", "from", "to") });
dialog("ruleIf", mergeRule(false));
dialog("ruleSkipIf", mergeRule(true));
dialog("matchFields", MatchFields);
dialog("checkErrors", CheckErrors);

// Rules without a field ask for it (If…Then…Else, Skip Record If); other rules run as given.
registerUiCommand("mailings.rules", async (editor, params) => {
  const p = obj(params);
  const rule = typeof p.rule === "string" ? p.rule.toUpperCase() : null;
  if (p.field == null && (rule === null || rule === "IF")) return editor.openDialog("ruleIf");
  if (p.field == null && rule === "SKIPIF") return editor.openDialog("ruleSkipIf");
  await engine(editor, "mailings.rules", params);
});
// Match Fields and Check for Errors show what they found.
for (const [id, name] of [["mailings.matchFields", "matchFields"], ["mailings.checkErrors", "checkErrors"]] as const) {
  registerUiCommand(id, async (editor, params) => {
    const result = obj(await engine(editor, id, params ?? {}));
    editor.openDialog(name, result);
  });
}
