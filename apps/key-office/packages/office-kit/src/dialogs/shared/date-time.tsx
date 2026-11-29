// Date and Time, every editor's: the formats today's date can be inserted in (each shown as it
// reads now), the language, Update automatically, and (where the editor keeps one) Set As Default.
// The languages, formats and their samples, and what OK runs come from the editor's binding.
import { useMemo, useState } from "react";
import type { DialogComponent, EditorController, EditorRegistry } from "../../state/editor";
import { Button, Check, Columns, Field, ListBox, Note, Select, Sheet } from "../index";

export interface DateTimeForm {
  format: string;
  language: string;
  update: boolean;
}

/** What an editor's Date and Time can do. */
export interface DateTimeBinding {
  /** `[code, name]`. */
  languages: [string, string][];
  /** The form it opens with (a saved default, the request's params…). */
  initial: (props?: Record<string, unknown>) => DateTimeForm;
  /** The formats a language offers, each with how `now` reads in it. */
  formats: (language: string, now: Date) => { value: string; label: string }[];
  apply: (editor: EditorController, form: DateTimeForm) => Promise<void>;
  /** Set As Default; without, the button is left out. */
  saveDefault?: (editor: EditorController, form: DateTimeForm) => void;
  /** A note under the language (what it lists). */
  note?: string;
  updateHint?: string;
  /** A language change keeps the format when the language has it (else picks its first). */
  keepFormat?: boolean;
}

export function DateTimeBody({ editor, props, close, binding }: { editor: EditorController; props?: Record<string, unknown>; close: () => void; binding: DateTimeBinding }) {
  const [form, setForm] = useState(() => binding.initial(props));
  const [saved, setSaved] = useState(false);
  const now = useMemo(() => new Date(), []);
  const formats = useMemo(() => binding.formats(form.language, now), [binding, form.language, now]);
  const ok = async () => {
    await binding.apply(editor, form);
    close();
  };
  return (
    <Sheet
      title="Date and Time"
      width={520}
      onOk={ok}
      okDisabled={!form.format}
      close={close}
      name="dateTime"
      footerStart={
        binding.saveDefault && (
          <Button
            onClick={() => {
              binding.saveDefault!(editor, form);
              setSaved(true);
              editor.host.notify?.("Default format saved.");
            }}
          >
            {saved ? "Saved as Default" : "Set As Default"}
          </Button>
        )
      }
    >
      <Columns template="1fr 200px">
        <Field label="Available formats">
          <ListBox
            label="Available formats"
            height={280}
            items={formats}
            value={form.format}
            onChange={(format) => (setForm({ ...form, format }), setSaved(false))}
            onActivate={(format) => void binding.apply(editor, { ...form, format }).then(close)}
          />
        </Field>
        <div className="kdx-stack" style={{ paddingTop: 18 }}>
          <Field label="Language">
            <Select
              value={form.language}
              options={binding.languages}
              onChange={(language) => {
                const list = binding.formats(language, now);
                setForm({ ...form, language, format: binding.keepFormat && list.some((f) => f.value === form.format) ? form.format : (list[0]?.value ?? "") });
                setSaved(false);
              }}
            />
          </Field>
          <Check checked={form.update} onChange={(update) => (setForm({ ...form, update }), setSaved(false))} label="Update automatically" hint={binding.updateHint} />
          {binding.note && <Note>{binding.note}</Note>}
        </div>
      </Columns>
    </Sheet>
  );
}

/** Registers Date and Time under `id`. */
export function registerDateTimeDialog(registry: EditorRegistry, id: string, binding: DateTimeBinding): void {
  const Dialog: DialogComponent = ({ editor, props, close }) => <DateTimeBody editor={editor} props={props} close={close} binding={binding} />;
  registry.registerDialog(id, Dialog);
}
