// Insert › Quick Parts › Field…: categories and field names on the left, the chosen field's
// properties on the right (date format, number format, bookmark, sequence, style…), Preserve
// formatting, and Field Codes to type the instruction. OK runs `insert.field {instr, result?}`.
import { useEffect, useMemo, useState } from "react";
import { registerDialog, type DialogComponent } from "../../state/editor";
import { arr, Button, Check, Columns, Field, ListBox, Note, obj, query, Section, Select, Sheet, str, TextArea, TextInput } from "../shared";
import { DATE_FORMATS } from "./date-time";
import { formatDate, linkTargets } from "./insert-util";

type Kind = "date" | "number" | "bookmark" | "sequence" | "merge" | "toc" | "style" | "plain";

export const FIELDS: [string, string, string][] = [
  ["CREATEDATE", "Date and Time", "When this document was first created"],
  ["DATE", "Date and Time", "The date it is today"],
  ["PRINTDATE", "Date and Time", "When this document was most recently printed"],
  ["SAVEDATE", "Date and Time", "When this document was most recently saved"],
  ["TIME", "Date and Time", "The time right now"],
  ["AUTHOR", "Document Information", "Who the document properties name as author"],
  ["COMMENTS", "Document Information", "Comments from the document properties"],
  ["FILENAME", "Document Information", "Name of the file this document is saved as"],
  ["KEYWORDS", "Document Information", "Keywords from the document properties"],
  ["LASTSAVEDBY", "Document Information", "Who last saved the document"],
  ["NUMCHARS", "Document Information", "How many characters the document holds"],
  ["NUMPAGES", "Document Information", "How many pages the whole document has"],
  ["NUMWORDS", "Document Information", "How many words the document holds"],
  ["REVNUM", "Document Information", "How many times the document has been saved"],
  ["SUBJECT", "Document Information", "Subject from the document properties"],
  ["TITLE", "Document Information", "Title from the document properties"],
  ["PAGE", "Numbering", "Number of the page the field sits on"],
  ["SECTION", "Numbering", "Number of the section the field sits in"],
  ["SECTIONPAGES", "Numbering", "How many pages this section has"],
  ["SEQ", "Numbering", "A numbered sequence (figures, tables…)"],
  ["PAGEREF", "Links and References", "Page on which a bookmarked passage falls"],
  ["REF", "Links and References", "Copy of the text a bookmark marks"],
  ["STYLEREF", "Links and References", "Text of the nearest paragraph with a given style (running headers)"],
  ["TOC", "Index and Tables", "A table of contents"],
  ["MERGEFIELD", "Mail Merge", "A mail merge field"],
];
const CATEGORIES = ["(All)", "Date and Time", "Document Information", "Links and References", "Index and Tables", "Mail Merge", "Numbering"];
const STYLEREF_SWITCHES: [string, string][] = [
  ["l", "Take the last match on the page"],
  ["n", "Show its list number"],
  ["r", "Show its number relative to this field"],
  ["w", "Show its number with all higher levels"],
  ["t", "Number only, without the label's words"],
  ["p", "Add whether it is above or below"],
];
const NUMBER_FORMATS: [string, string][] = [
  ["", "(none)"],
  ["Arabic", "1, 2, 3, …"],
  ["alphabetic", "a, b, c, …"],
  ["ALPHABETIC", "A, B, C, …"],
  ["roman", "i, ii, iii, …"],
  ["ROMAN", "I, II, III, …"],
  ["Ordinal", "1st, 2nd, 3rd, …"],
  ["CardText", "One, Two, Three, …"],
  ["OrdText", "First, Second, Third, …"],
];
const TEXT_FORMATS: [string, string][] = [
  ["", "(none)"],
  ["Upper", "Uppercase"],
  ["Lower", "Lowercase"],
  ["FirstCap", "First capital"],
  ["Caps", "Title case"],
];

const takesTextFormat = (name: string) => ["AUTHOR", "COMMENTS", "FILENAME", "KEYWORDS", "LASTSAVEDBY", "SUBJECT", "TITLE", "REF", "STYLEREF", "MERGEFIELD"].includes(name);

export function fieldKind(name: string): Kind {
  if (["DATE", "TIME", "CREATEDATE", "SAVEDATE", "PRINTDATE"].includes(name)) return "date";
  if (["PAGE", "NUMPAGES", "SECTION", "SECTIONPAGES", "NUMWORDS", "NUMCHARS", "REVNUM"].includes(name)) return "number";
  if (name === "REF" || name === "PAGEREF") return "bookmark";
  if (name === "SEQ") return "sequence";
  if (name === "MERGEFIELD") return "merge";
  if (name === "TOC") return "toc";
  if (name === "STYLEREF") return "style";
  return "plain";
}

/** The field type a code starts with (`PAGE \* roman` → `PAGE`). */
export function fieldName(code: string): string {
  const t = code.trim();
  const end = t.search(/[\s"]/);
  return (end < 0 ? t : t.slice(0, end)).toUpperCase();
}

/** The `\*` text formats a typed code holds, in order (the ones the Format box knows). */
export function textFormats(code: string): string[] {
  const all: string[] = [];
  let quoted = false;
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if (c === "\\" && quoted) {
      i++;
    } else if (c === '"') quoted = !quoted;
    else if (c === "\\" && code[i + 1] === "*") {
      i += 2;
      while (/\s/.test(code[i] ?? "")) i++;
      let word = "";
      while (i < code.length && !/[\s\\"]/.test(code[i])) word += code[i++];
      i--;
      const f = TEXT_FORMATS.find(([v]) => v && v.toLowerCase() === word.toLowerCase());
      if (f) all.push(f[0]);
    }
  }
  return all;
}

const underscored = (s: string) => s.split(/\s+/).filter(Boolean).join("_");

export interface FieldState {
  name: string;
  dateFormat: string;
  numberFormat: string;
  textFormat: string;
  typedTextFormats: string[];
  target: string;
  styleSwitches: string;
  preserve: boolean;
}

/** The instruction the properties stand for (the egui FieldForm's `instruction`). */
export function instruction(f: FieldState): string {
  let s = f.name;
  const target = f.target.trim();
  const kind = fieldKind(f.name);
  if (kind === "date" && f.dateFormat.trim()) s += ` \\@ "${f.dateFormat.trim().replace(/"/g, "")}"`;
  else if (kind === "bookmark" && target) s += ` ${underscored(target)} \\h`;
  else if (kind === "sequence") s += ` ${target ? underscored(target) : "Figure"}`;
  else if (kind === "merge" && target) s += /\s/.test(target) ? ` "${target.replace(/"/g, "")}"` : ` ${target}`;
  else if (kind === "toc") s += ' \\o "1-3" \\h \\z \\u';
  else if (kind === "style" && target) {
    s += ` "${target.replace(/["\\]/g, "")}"`;
    for (const [c] of STYLEREF_SWITCHES) if (f.styleSwitches.includes(c)) s += ` \\${c}`;
  }
  if ((kind === "number" || kind === "sequence") && f.numberFormat) s += ` \\* ${f.numberFormat}`;
  if (takesTextFormat(f.name) && f.textFormat) {
    if (f.typedTextFormats.length && f.typedTextFormats[f.typedTextFormats.length - 1] === f.textFormat) for (const v of f.typedTextFormats) s += ` \\* ${v}`;
    else s += ` \\* ${f.textFormat}`;
  }
  if (f.preserve && kind !== "toc") s += " \\* MERGEFORMAT";
  return s;
}

function mergeFieldName(code: string): string {
  const t = code.trimStart();
  const end = t.search(/[\s"]/);
  const rest = (end < 0 ? "" : t.slice(end)).trimStart();
  if (rest.startsWith('"')) return rest.slice(1).split('"')[0] ?? "";
  return rest.split(/\s+/)[0] ?? "";
}

/** `insert.field` params for a code; null when it is empty or too long. */
export function fieldParams(code: string): { instr: string; result?: string } | null {
  if (!code || new TextEncoder().encode(code).length > 4096) return null;
  return fieldName(code) === "MERGEFIELD" ? { instr: code, result: `«${mergeFieldName(code)}»` } : { instr: code };
}

const FieldDialog: DialogComponent = ({ editor, close }) => {
  const [category, setCategory] = useState("(All)");
  const [bookmarks, setBookmarks] = useState<string[]>([]);
  const [styles, setStyles] = useState<string[]>([]);
  const [mergeFields, setMergeFields] = useState<string[]>([]);
  const [f, setF] = useState<FieldState>({ name: "DATE", dateFormat: "M/d/yyyy", numberFormat: "", textFormat: "", typedTextFormats: [], target: "", styleSwitches: "", preserve: true });
  const [codes, setCodes] = useState(false);
  const [code, setCode] = useState("");
  const now = useMemo(() => new Date(), []);

  useEffect(() => {
    linkTargets(editor)
      .then((t) => setBookmarks([...new Set(t.bookmarks)].sort((a, b) => a.localeCompare(b))))
      .catch(() => undefined);
    query(editor, "styles.list")
      .then((list) => {
        const names = arr(list)
          .map(obj)
          .filter((s) => /^(paragraph|character|linked)$/i.test(str(s.kind)) && s.hidden !== true)
          .map((s) => str(s.name))
          .filter(Boolean);
        setStyles([...new Set(names)].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())));
      })
      .catch(() => undefined);
    // Merge fields: the headers of the attached recipient list (host query; empty when none).
    query(editor, "mailings.fields")
      .then((v) => setMergeFields(arr(obj(v).headers ?? v).map((h) => str(h)).filter(Boolean)))
      .catch(() => undefined);
  }, [editor]);

  const select = (name: string) => {
    const kind = fieldKind(name);
    const target =
      kind === "bookmark" ? bookmarks[0] ?? "" : kind === "sequence" ? "Figure" : kind === "merge" ? mergeFields[0] ?? "" : kind === "style" ? styles.find((n) => n.toLowerCase() === "heading 1") ?? styles[0] ?? "Heading 1" : "";
    const next: FieldState = { ...f, name, numberFormat: "", textFormat: "", typedTextFormats: [], target, styleSwitches: "", dateFormat: kind === "date" ? (name === "TIME" ? "h:mm am/pm" : "M/d/yyyy") : f.dateFormat };
    setF(next);
    setCode(instruction(next));
  };
  const finalCode = codes ? code.trim() : instruction(f);
  const params = fieldParams(finalCode);

  const toggleCodes = () => {
    if (!codes) setCode(instruction(f));
    else if (takesTextFormat(f.name) && (fieldName(code) === f.name || (f.name === "MERGEFIELD" && fieldName(code) === "MERGEFIELD"))) {
      const typed = textFormats(code);
      setF({ ...f, typedTextFormats: typed, textFormat: typed[typed.length - 1] ?? "" });
    }
    setCodes(!codes);
  };

  const names = FIELDS.filter(([, cat]) => category === "(All)" || cat === category);
  const kind = fieldKind(f.name);
  const set = (patch: Partial<FieldState>) => setF({ ...f, ...patch });

  return (
    <Sheet
      title="Field"
      width={700}
      presentation="window"
      onOk={async () => {
        if (!params) return;
        await editor.run("insert.field", params);
        close();
      }}
      okDisabled={!params}
      close={close}
      name="field"
      footerStart={<Button onClick={toggleCodes}>{codes ? "Hide Codes" : "Field Codes"}</Button>}
    >
      <Columns template="240px 1fr">
        <Section title="Please choose a field" plain>
          <Field label="Categories:">
            <Select value={category} options={CATEGORIES} onChange={setCategory} />
          </Field>
          <Field label="Field names:">
            <ListBox label="Field names" height={300} items={names.map(([n]) => ({ value: n, label: n }))} value={f.name} onChange={select} />
          </Field>
        </Section>
        <Section title="Field properties" plain>
          <Note>Description: {FIELDS.find(([n]) => n === f.name)?.[2]}</Note>
          {codes ? (
            <>
              <Field label="Field codes:">
                <TextArea value={code} onChange={setCode} rows={3} label="Field codes" />
              </Field>
              <Note>Type the field's name and its switches, for example PAGE \* roman.</Note>
            </>
          ) : (
            <>
              {kind === "date" && (
                <>
                  <Field label="Date formats:">
                    <TextInput value={f.dateFormat} onChange={(dateFormat) => set({ dateFormat })} mono />
                  </Field>
                  <ListBox height={170} label="Date formats" items={DATE_FORMATS.map((p) => ({ value: p, label: formatDate(p, "en-US", now) }))} value={DATE_FORMATS.includes(f.dateFormat) ? f.dateFormat : null} onChange={(dateFormat) => set({ dateFormat })} />
                </>
              )}
              {(kind === "number" || kind === "sequence") && (
                <>
                  {kind === "sequence" && (
                    <Field label="Sequence name:">
                      <TextInput value={f.target} onChange={(target) => set({ target })} />
                    </Field>
                  )}
                  <Field label="Format:">
                    <Select value={f.numberFormat} options={NUMBER_FORMATS} onChange={(numberFormat) => set({ numberFormat })} />
                  </Field>
                </>
              )}
              {kind === "bookmark" &&
                (bookmarks.length === 0 ? (
                  <>
                    <Field label="Bookmark name:">
                      <TextInput value={f.target} onChange={(target) => set({ target })} />
                    </Field>
                    <Note>The document has no bookmarks yet.</Note>
                  </>
                ) : (
                  <Field label="Bookmark name:">
                    <Select value={bookmarks.includes(f.target) ? f.target : null} options={bookmarks} onChange={(target) => set({ target })} />
                  </Field>
                ))}
              {kind === "merge" && (
                <>
                  <Field label="Field name:">
                    <TextInput value={f.target} onChange={(target) => set({ target })} />
                  </Field>
                  {mergeFields.length > 0 && (
                    <Field label="Merge fields:">
                      <Select value={mergeFields.includes(f.target) ? f.target : null} options={mergeFields} onChange={(target) => set({ target })} />
                    </Field>
                  )}
                </>
              )}
              {kind === "style" && (
                <>
                  <Field label="Style name:">
                    <Select value={styles.includes(f.target) ? f.target : null} options={styles.length ? styles : [f.target]} onChange={(target) => set({ target })} />
                  </Field>
                  <div className="kdx-stack" style={{ gap: 0 }}>
                    {STYLEREF_SWITCHES.map(([c, label]) => (
                      <Check key={c} checked={f.styleSwitches.includes(c)} label={label} onChange={(on) => set({ styleSwitches: on ? f.styleSwitches.replace(c, "") + c : f.styleSwitches.replace(c, "") })} />
                    ))}
                  </div>
                </>
              )}
              {(kind === "toc" || kind === "plain") && !takesTextFormat(f.name) && <Note>This field has no options.</Note>}
              {takesTextFormat(f.name) && (
                <Field label="Format:">
                  <Select value={f.textFormat} options={TEXT_FORMATS} onChange={(textFormat) => set({ textFormat, typedTextFormats: [] })} />
                </Field>
              )}
              <Check checked={f.preserve} onChange={(preserve) => set({ preserve })} label="Preserve formatting during updates" />
            </>
          )}
        </Section>
      </Columns>
      <Note>
        Field code: <code className="kdx-code">{finalCode}</code>
      </Note>
    </Sheet>
  );
};

registerDialog("field", FieldDialog);
