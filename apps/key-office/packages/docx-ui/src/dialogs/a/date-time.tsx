// Insert › Date & Time, the office kit's body bound to Word: today's date in Word's date pictures,
// the language, Update automatically; OK runs `insert.dateTime {format, language, update}`; Set As
// Default keeps them.
import { registerDateTimeDialog, type DateTimeBinding, type DateTimeForm } from "@key/office-kit/dialogs/shared/date-time";
import { docxRegistry } from "../../state/editor";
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

const formatsOf = (language: string) => (language === "pt-BR" ? PT_DATE_FORMATS : DATE_FORMATS);

function initial(): DateTimeForm {
  const saved = loadPref<Partial<DateTimeForm>>("dateTime", {});
  const ui = typeof navigator !== "undefined" ? navigator.language : "en-US";
  const language = (saved.language || ui).toLowerCase().startsWith("pt") ? "pt-BR" : "en-US";
  const list = formatsOf(language);
  return { language, format: saved.format && list.includes(saved.format) ? saved.format : list[0], update: !!saved.update };
}

export const docxDateTimeBinding: DateTimeBinding = {
  languages: [
    ["en-US", "English (United States)"],
    ["pt-BR", "Portuguese (Brazil)"],
  ],
  initial,
  formats: (language, now) => formatsOf(language).map((p) => ({ value: p, label: formatDate(p, language, now) })),
  apply: async (editor, f) => void (await editor.run("insert.dateTime", { format: f.format, language: f.language, update: f.update })),
  saveDefault: (_editor, f) => savePref("dateTime", f),
  updateHint: "Inserts a DATE field that shows the current date.",
};

registerDateTimeDialog(docxRegistry, "dateTime", docxDateTimeBinding);
