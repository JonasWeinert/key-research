// Developer › Controls › Properties (`controlProperties`): a content control's title, tag, locks
// and, by kind, its list entries, date format or check box symbols. OK runs `developer.properties`.
import { useEffect, useState } from "react";
import { registerDialog, type DialogComponent } from "../../state/editor";
import { arr, bool, Button, Check, Field, obj, query, Section, Sheet, str, TextInput, useLoad } from "../shared";
import "./layout.css";

const MAX_LIST_ITEMS = 1000;
const DATE_FORMATS = ["M/d/yyyy", "d.M.yyyy", "yyyy-MM-dd", "dddd, MMMM d, yyyy"];

interface Entry {
  display: string;
  value: string;
}
interface ControlForm {
  at: unknown;
  kind: string;
  title: string;
  tag: string;
  lockDelete: boolean;
  lockEdit: boolean;
  temporary: boolean;
  multiLine: boolean;
  placeholder: string;
  items: Entry[];
  format: string;
  checkedSymbol: string;
  uncheckedSymbol: string;
}

/** `developer.properties` parameters (egui `ControlForm::params`). */
export function controlParams(f: ControlForm): Record<string, unknown> {
  const v: Record<string, unknown> = { at: f.at, title: f.title, tag: f.tag, lockDelete: f.lockDelete, lockEdit: f.lockEdit, temporary: f.temporary };
  if (f.placeholder.trim()) v.placeholder = f.placeholder;
  if (f.kind === "plainText") v.multiLine = f.multiLine;
  else if (f.kind === "comboBox" || f.kind === "dropDown") v.items = f.items.filter((e) => e.display.trim()).map((e) => ({ display: e.display, value: e.value || e.display }));
  else if (f.kind === "date") v.format = f.format;
  else if (f.kind === "checkBox") {
    v.checkedSymbol = f.checkedSymbol;
    v.uncheckedSymbol = f.uncheckedSymbol;
  }
  return v;
}

const ControlPropertiesDialog: DialogComponent = ({ editor, close }) => {
  const loaded = useLoad(async (): Promise<ControlForm | null> => {
    let v: Record<string, unknown>;
    try {
      v = obj(await query(editor, "developer.control", {}));
    } catch {
      return null;
    }
    if (!Object.keys(v).length) return null;
    // The content starts just after the start marker (U+FFFC, three bytes).
    const start = obj(v.start);
    const at = typeof start.off === "number" ? { ...start, off: start.off + 3 } : null;
    return {
      at,
      kind: str(v.type),
      title: str(v.title),
      tag: str(v.tag),
      lockDelete: bool(v.lockDelete),
      lockEdit: bool(v.lockEdit),
      temporary: bool(v.temporary),
      multiLine: bool(v.multiLine),
      placeholder: str(v.placeholder),
      items: arr(v.items).map((i) => ({ display: str(obj(i).display), value: str(obj(i).value) })),
      format: str(v.format),
      checkedSymbol: str(v.checkedSymbol),
      uncheckedSymbol: str(v.uncheckedSymbol),
    };
  }, []);
  useEffect(() => {
    if (!loaded.loading && !loaded.data) {
      editor.host.notify?.("Put the caret in a content control first.", "info");
      close();
    }
  }, [loaded.loading, loaded.data, editor, close]);
  const [edit, setEdit] = useState<ControlForm | null>(null);
  const f = edit ?? loaded.data ?? null;
  if (!f) return null;
  const set = (p: Partial<ControlForm>) => setEdit({ ...f, ...p });
  const setItem = (i: number, p: Partial<Entry>) => set({ items: f.items.map((e, j) => (j === i ? { ...e, ...p } : e)) });
  const list = f.kind === "comboBox" || f.kind === "dropDown";
  return (
    <Sheet
      title="Content Control Properties"
      width={480}
      onOk={async () => {
        await editor.run("developer.properties", controlParams(f));
        close();
      }}
      close={close}
      name="controlProperties"
    >
      <Section title="General">
        <div className="kdx-pad kdx-stack">
          <Field label="Title">
            <TextInput value={f.title} onChange={(title) => set({ title })} autoFocus />
          </Field>
          <Field label="Tag">
            <TextInput value={f.tag} onChange={(tag) => set({ tag })} />
          </Field>
          {!["checkBox", "picture", "repeatingSection", "repeatingSectionItem"].includes(f.kind) && (
            <Field label="Placeholder text">
              <TextInput value={f.placeholder} onChange={(placeholder) => set({ placeholder })} />
            </Field>
          )}
        </div>
      </Section>
      <Section title="Locking">
        <div className="kdx-pad kdx-stack">
          <Check checked={f.lockDelete} onChange={(lockDelete) => set({ lockDelete })} label="Content control can't be deleted" />
          <Check checked={f.lockEdit} onChange={(lockEdit) => set({ lockEdit })} label="Contents can't be edited" />
          <Check checked={f.temporary} onChange={(temporary) => set({ temporary })} label="Remove content control when contents are edited" />
          {f.kind === "plainText" && <Check checked={f.multiLine} onChange={(multiLine) => set({ multiLine })} label="Allow carriage returns (multiple paragraphs)" />}
        </div>
      </Section>
      {list && (
        <Section
          title="List entries"
          aside={
            <Button variant="ghost" disabled={f.items.length >= MAX_LIST_ITEMS} onClick={() => set({ items: [...f.items, { display: "", value: "" }] })}>
              Add
            </Button>
          }
        >
          <div className="kdx-pad kdx-entries">
            <small>Display name</small>
            <small>Value</small>
            <span />
            {f.items.map((e, i) => (
              <EntryRow key={i} entry={e} onChange={(p) => setItem(i, p)} onRemove={() => set({ items: f.items.filter((_, j) => j !== i) })} />
            ))}
          </div>
        </Section>
      )}
      {f.kind === "date" && (
        <Section title="Date picker">
          <div className="kdx-pad kdx-stack">
            <Field label="Display the date like this">
              <TextInput value={f.format} onChange={(format) => set({ format })} mono />
            </Field>
            <div className="kdx-chips">
              {DATE_FORMATS.map((pic) => (
                <Button key={pic} pressed={f.format === pic} onClick={() => set({ format: pic })}>
                  {pic}
                </Button>
              ))}
            </div>
          </div>
        </Section>
      )}
      {f.kind === "checkBox" && (
        <Section title="Check box">
          <div className="kdx-pad kdx-stack">
            <Field label="Checked symbol">
              <TextInput value={f.checkedSymbol} onChange={(checkedSymbol) => set({ checkedSymbol })} width={80} />
            </Field>
            <Field label="Unchecked symbol">
              <TextInput value={f.uncheckedSymbol} onChange={(uncheckedSymbol) => set({ uncheckedSymbol })} width={80} />
            </Field>
          </div>
        </Section>
      )}
    </Sheet>
  );
};

function EntryRow({ entry, onChange, onRemove }: { entry: Entry; onChange: (p: Partial<Entry>) => void; onRemove: () => void }) {
  return (
    <>
      <TextInput value={entry.display} onChange={(display) => onChange({ display })} label="Display name" />
      <TextInput value={entry.value} onChange={(value) => onChange({ value })} label="Value" placeholder={entry.display} />
      <Button variant="danger" onClick={onRemove}>
        Remove
      </Button>
    </>
  );
}

registerDialog("controlProperties", ControlPropertiesDialog);
