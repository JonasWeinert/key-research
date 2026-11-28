// Insert › Date & Time: a list of today's date in Word's formats, the language, Update
// automatically; OK runs `insert.dateTime {format, language, update}`; Set As Default keeps them.
import { useMemo, useState } from "react";
import { registerDialog, type DialogComponent } from "../../state/editor";
import { Button, Check, Columns, Field, ListBox, Select, Sheet } from "../shared";
import { formatDate, loadPref, savePref } from "./insert-util";

/** Word's date pictures (also the Field dialog's). */
export const DATE_FORMATS = [
  "M/d/yyyy",
  "dddd, MMMM d, yyyy",
  "MMMM d, yyyy",
  "M/d/yy",
  "yyyy-MM-dd",
  "d-MMM-yy",
  "M.d.yyyy",
  "d MMMM yyyy",
  "MMMM yy",
  "MMM-yy",
  "M/d/yyyy h:mm am/pm",
  "M/d/yyyy h:mm:ss am/pm",
  "h:mm am/pm",
  "h:mm:ss am/pm",
  "HH:mm",
  "HH:mm:ss",
];
const PT_DATE_FORMATS = [
  "dd/MM/yyyy",
  "dddd, d 'de' MMMM 'de' yyyy",
  "d 'de' MMMM 'de' yyyy",
  "dd/MM/yy",
  "yyyy-MM-dd",
  "d-MMM-yy",
  "dd.MM.yyyy",
  "d MMMM yyyy",
  "MMM-yy",
  "dd/MM/yyyy HH:mm",
  "dd/MM/yyyy HH:mm:ss",
  "HH:mm",
  "HH:mm:ss",
];

interface DateDefaults {
  format: string;
  language: string;
  update: boolean;
}

const formatsOf = (language: string) => (language === "pt-BR" ? PT_DATE_FORMATS : DATE_FORMATS);

function initial(): DateDefaults {
  const saved = loadPref<Partial<DateDefaults>>("dateTime", {});
  const ui = typeof navigator !== "undefined" ? navigator.language : "en-US";
  const language = (saved.language || ui).toLowerCase().startsWith("pt") ? "pt-BR" : "en-US";
  const list = formatsOf(language);
  return { language, format: saved.format && list.includes(saved.format) ? saved.format : list[0], update: !!saved.update };
}

const DateTimeDialog: DialogComponent = ({ editor, close }) => {
  const [form, setForm] = useState(initial);
  const [saved, setSaved] = useState(false);
  const now = useMemo(() => new Date(), []);
  const formats = formatsOf(form.language);
  const ok = async () => {
    await editor.run("insert.dateTime", { format: form.format, language: form.language, update: form.update });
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
        <Button
          onClick={() => {
            savePref("dateTime", form);
            setSaved(true);
            editor.host.notify?.("Default format saved.");
          }}
        >
          {saved ? "Saved as Default" : "Set As Default"}
        </Button>
      }
    >
      <Columns template="1fr 200px">
        <Field label="Available formats">
          <ListBox
            label="Available formats"
            height={280}
            items={formats.map((p) => ({ value: p, label: formatDate(p, form.language, now) }))}
            value={form.format}
            onChange={(format) => (setForm({ ...form, format }), setSaved(false))}
            onActivate={(format) => void editor.run("insert.dateTime", { format, language: form.language, update: form.update }).then(close)}
          />
        </Field>
        <div className="kdx-stack" style={{ paddingTop: 18 }}>
          <Field label="Language">
            <Select
              value={form.language}
              options={[
                ["en-US", "English (United States)"],
                ["pt-BR", "Portuguese (Brazil)"],
              ]}
              onChange={(language) => (setForm({ ...form, language, format: formatsOf(language)[0] }), setSaved(false))}
            />
          </Field>
          <Check checked={form.update} onChange={(update) => (setForm({ ...form, update }), setSaved(false))} label="Update automatically" hint="Inserts a DATE field that shows the current date." />
        </div>
      </Columns>
    </Sheet>
  );
};

registerDialog("dateTime", DateTimeDialog);
