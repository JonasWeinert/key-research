// Insert › Text › Date & Time (`dateTime`, also the engine's request when `insert.dateTime` runs with
// no keys): the office kit's Date and Time bound to DeckCraft (egui dialogs/date_time.rs). The
// formats are PowerPoint's `datetime1`…`datetime13` field types; each row shows how it reads now in
// the language (named months and AM/PM exist for English only, as DeckCraft computes them). OK runs
// `insert.dateTime {format, update, language}`.
import { registerDateTimeDialog, type DateTimeBinding, type DateTimeForm } from "@key/office-kit/dialogs/shared/date-time";
import { bool, obj, str } from "@key/office-kit/dialogs/engine";
import { pptxRegistry, registerInputDialog } from "../../state/controller";

export const DATE_KINDS = Array.from({ length: 13 }, (_, i) => `datetime${i + 1}`);

export const DATE_LANGS: [string, string][] = [
  ["en-US", "English (United States)"],
  ["en-GB", "English (United Kingdom)"],
  ["fr-FR", "French (France)"],
  ["ja-JP", "Japanese"],
  ["sv-SE", "Swedish"],
];

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const p2 = (n: number) => String(n).padStart(2, "0");

function shortDate(lang: string, d: Date): string {
  const [y, m, day] = [d.getFullYear(), d.getMonth() + 1, d.getDate()];
  if (["en-gb", "en-au", "en-nz", "en-ie", "en-in"].includes(lang)) return `${p2(day)}/${p2(m)}/${y}`;
  if (["en-ca", "fr-ca", "en-za"].includes(lang)) return `${y}-${p2(m)}-${p2(day)}`;
  const primary = lang.split(/[-_]/)[0];
  if (["fr", "es", "it", "pt", "el", "ca", "vi"].includes(primary)) return `${p2(day)}/${p2(m)}/${y}`;
  if (["de", "ru", "pl", "cs", "sk", "tr", "fi", "nb", "nn", "no", "da", "uk", "ro"].includes(primary)) return `${p2(day)}.${p2(m)}.${y}`;
  if (primary === "nl") return `${day}-${m}-${y}`;
  if (primary === "ja" || primary === "zh") return `${y}/${m}/${day}`;
  if (["ko", "sv", "lt"].includes(primary)) return `${y}-${p2(m)}-${p2(day)}`;
  return `${m}/${day}/${y}`;
}

/** How a date field of `kind` reads at `now` in `lang` (deckcraft_text::datetime::field_text); null
 *  for a kind the language can't show (named months outside English) or an unknown kind. */
export function dateFieldText(kind: string, lang: string | null | undefined, now: Date): string | null {
  const l = (lang ?? "").trim().toLowerCase() || "en-us";
  const english = l === "en" || l.startsWith("en-");
  const month = MONTHS[now.getMonth()];
  const mon = month.slice(0, 3);
  const day = DAYS[now.getDay()];
  const [d, y] = [now.getDate(), now.getFullYear()];
  const yy = p2(((y % 100) + 100) % 100);
  const h = now.getHours();
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const ampm = h < 12 ? "AM" : "PM";
  const [mi, s] = [p2(now.getMinutes()), p2(now.getSeconds())];
  const short = shortDate(l, now);
  const dayFirst = ["en-gb", "en-au", "en-nz", "en-ie", "en-in"].includes(l);
  const named = (t: string) => (english ? t : null);
  switch (kind) {
    case "datetime":
    case "datetimeFigureOut":
    case "datetime1":
      return short;
    case "datetime2":
      if (l === "en-ie") return named(`${day} ${d} ${month} ${y}`);
      return named(dayFirst || l === "en-za" ? `${day}, ${d} ${month} ${y}` : `${day}, ${month} ${d}, ${y}`);
    case "datetime3":
      return named(l === "en-gb" || l === "en-au" ? `${d} ${month}, ${y}` : `${d} ${month} ${y}`);
    case "datetime4":
      return named(dayFirst ? `${d} ${month} ${y}` : `${month} ${d}, ${y}`);
    case "datetime5":
      return named(`${d}-${mon}-${yy}`);
    case "datetime6":
      return named(`${month} ${yy}`);
    case "datetime7":
      return named(`${mon}-${yy}`);
    case "datetime8":
      return named(`${short} ${h12}:${mi} ${ampm}`);
    case "datetime9":
      return named(`${short} ${h12}:${mi}:${s} ${ampm}`);
    case "datetime10":
      return `${h}:${mi}`;
    case "datetime11":
      return `${h}:${mi}:${s}`;
    case "datetime12":
      return named(`${h12}:${mi} ${ampm}`);
    case "datetime13":
      return named(`${h12}:${mi}:${s} ${ampm}`);
    default:
      return null;
  }
}

/** The rows a language lists: each kind it can show, with how it reads now. */
export function dateRows(lang: string, now: Date): { value: string; label: string }[] {
  const rows = DATE_KINDS.flatMap((k) => {
    const t = dateFieldText(k, lang, now);
    return t === null ? [] : [{ value: k, label: t }];
  });
  return rows.length ? rows : [{ value: "datetime1", label: "datetime1" }];
}

/** `insert.dateTime`'s params: a format the language can't show falls back to `datetime1` (egui). */
export function dateTimeParams(f: DateTimeForm): { format: string; update: boolean; language: string } {
  const format = dateFieldText(f.format, f.language, new Date(2026, 9, 9, 20, 5, 7)) === null ? "datetime1" : f.format;
  return { format, update: f.update, language: f.language };
}

function initial(props?: Record<string, unknown>): DateTimeForm {
  const seed = { ...obj(props), ...obj(props?.params) };
  const ui = typeof navigator !== "undefined" ? navigator.language : "en-US";
  const asked = str(seed.language);
  const language = DATE_LANGS.some(([k]) => k === asked) ? asked : DATE_LANGS.some(([k]) => k === ui) ? ui : "en-US";
  const format = DATE_KINDS.includes(str(seed.format)) ? str(seed.format) : "datetime1";
  return { language, format: dateFieldText(format, language, new Date()) === null ? "datetime1" : format, update: bool(seed.update, true) };
}

export const pptxDateTimeBinding: DateTimeBinding = {
  languages: DATE_LANGS,
  initial,
  formats: dateRows,
  keepFormat: true,
  apply: async (editor, f) => void (await editor.run("insert.dateTime", dateTimeParams(f))),
  note: "Month names and AM/PM are listed for English. Other languages list the numeric date and 24-hour time.",
  updateHint: "Inserts a date field that shows the current date when the deck is opened or shown.",
};

registerDateTimeDialog(pptxRegistry, "dateTime", pptxDateTimeBinding);

registerInputDialog((id, params) => (id === "insert.dateTime" && Object.keys(obj(params)).length === 0 ? "dateTime" : null));
