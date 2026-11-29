// Review dialogs: Compare / Combine Documents, AutoCorrect Options (egui dialogs_review.rs), Track Changes
// Options (dialogs_lists.rs) and Language (dialogs_layout/text.rs).
import { useEffect, useMemo, useState } from "react";
import type { DialogComponent, EditorController } from "../../../state/editor";
import {
  Btn,
  Check,
  Choice,
  ListBox,
  Radios,
  Row,
  Section,
  Sheet,
  Tabs,
  TextField,
  arr,
  bool,
  dialog,
  engine,
  errorText,
  lacks,
  noSettings,
  num,
  obj,
  query,
  str,
  useRun,
  type Option,
} from "../kit";

// ── Compare / Combine ───────────────────────────────────────────────────

const COMPARE_SETTINGS: [string, string][] = [
  ["moves", "Moves"],
  ["comments", "Comments"],
  ["formatting", "Formatting"],
  ["caseChanges", "Case changes"],
  ["whiteSpace", "White space"],
  ["tables", "Tables"],
  ["headersFooters", "Headers and footers"],
  ["footnotes", "Footnotes and endnotes"],
  ["textBoxes", "Text boxes"],
  ["fields", "Fields"],
];

function compareStatus(v: unknown): string {
  const o = obj(v);
  const base = `Compared: ${num(o.changes)} changes`;
  const missing = arr<string>(o.notHonoured)
    .filter((k) => k === "tables" || k === "level")
    .map((k) => (k === "tables" ? "Tables" : "Character level"));
  return missing.length ? `${base} (not compared: ${missing.join(", ")})` : base;
}

function PathRow({ editor, label, value, onChange, disabled }: { editor: EditorController; label: string; value: string; onChange: (v: string) => void; disabled?: boolean }) {
  const files = editor.host.files;
  return (
    <Row label={label} disabled={disabled}>
      <TextField value={value} onChange={onChange} disabled={disabled} placeholder="Choose a document" />
      <Btn
        size="small"
        disabled={disabled || !files}
        title={files ? undefined : "Choosing a file needs Key's file picker"}
        onClick={async () => {
          const path = await files?.open({ filters: [{ name: "Documents", extensions: ["docx", "docm", "dotx", "doc", "odt", "rtf", "txt", "md"] }] });
          if (path) onChange(path);
        }}
      >
        Browse…
      </Btn>
    </Row>
  );
}

function compareDialog(combine: boolean): DialogComponent {
  return ({ editor, close }) => {
    const [originalCurrent, setOriginalCurrent] = useState(true);
    const [original, setOriginal] = useState("");
    const [revised, setRevised] = useState("");
    const [author, setAuthor] = useState(editor.host.author ?? "");
    const [more, setMore] = useState(false);
    const [settings, setSettings] = useState<boolean[]>(COMPARE_SETTINGS.map(() => true));
    const [characterLevel, setCharacterLevel] = useState(false);
    const [showIn, setShowIn] = useState("new");
    const { run, error } = useRun(editor, close);
    const ready = revised.trim() !== "" && (originalCurrent || original.trim() !== "");
    const accept = async () => {
      const v: Record<string, unknown> = { path: revised.trim(), author: author.trim(), level: characterLevel ? "character" : "word", showIn };
      if (!originalCurrent) v.original = original.trim();
      COMPARE_SETTINGS.forEach(([k], i) => (v[k] = settings[i]));
      const r = await run(combine ? "review.combine" : "review.compare", v);
      if (r !== undefined) editor.host.notify?.(compareStatus(r), "info");
    };
    return (
      <Sheet title={combine ? "Combine Documents" : "Compare Documents"} size="lg" onCancel={close} onAccept={accept} acceptDisabled={!ready} error={error} start={<Btn onClick={() => setMore(!more)}>{more ? "Less" : "More"}</Btn>}>
        <Section title="Original document">
          <Row>
            <Radios inline value={originalCurrent ? 1 : 0} options={[{ value: 1, label: "This document" }, { value: 0, label: "Another file" }]} onChange={(v) => setOriginalCurrent(v === 1)} />
          </Row>
          <PathRow editor={editor} label="File" value={original} onChange={(p) => (setOriginal(p), setOriginalCurrent(false))} disabled={originalCurrent} />
        </Section>
        <Section title="Revised document">
          <PathRow editor={editor} label="File" value={revised} onChange={setRevised} />
          <Row label="Label changes with">
            <TextField value={author} onChange={setAuthor} />
          </Row>
        </Section>
        {more && (
          <>
            <Section title="Comparison settings" note="Formatting, case changes, white space and tables are compared; the other settings are kept for later.">
              <div className="kdxb-refs-two">
                {COMPARE_SETTINGS.map(([k, label], i) => (
                  <Row key={k}>
                    <Check checked={settings[i]} onChange={(on) => setSettings(settings.map((s, j) => (j === i ? on : s)))} label={label} />
                  </Row>
                ))}
              </div>
            </Section>
            <Section title="Show changes">
              <Row label="Show changes at">
                <Radios inline value={characterLevel ? 1 : 0} options={[{ value: 0, label: "Word level" }, { value: 1, label: "Character level" }]} onChange={(v) => setCharacterLevel(v === 1)} />
              </Row>
              <Row label="Show changes in">
                <Radios
                  value={showIn}
                  options={[
                    { value: "original", label: "Original document" },
                    { value: "revised", label: "Revised document" },
                    { value: "new", label: "New document" },
                  ]}
                  onChange={setShowIn}
                />
              </Row>
            </Section>
          </>
        )}
      </Sheet>
    );
  };
}

// ── AutoCorrect Options ─────────────────────────────────────────────────

const SWITCHES = [
  "replaceText", "twoInitialCaps", "capSentences", "capCells", "capDays", "capsLock", "smartQuotes", "fractions", "ordinals", "boldItalic",
  "dashes", "links", "bullets", "numbering", "borderLines", "tabIndent", "headingStyles", "doubleSpacePeriod", "autoAddFirstLetter", "autoAddInitialCaps",
] as const;
type Switch = (typeof SWITCHES)[number];

interface AcLists {
  entries: { from: string; to: string; builtIn: boolean }[];
  exceptions: string[];
}

function acLists(v: unknown): AcLists {
  const o = obj(v);
  return {
    entries: arr<Record<string, unknown>>(o.entries).map((e) => ({ from: str(e.from), to: str(e.to), builtIn: bool(e.builtIn) })),
    exceptions: arr<unknown>(o.exceptions).map((e) => str(e)),
  };
}

const AutoCorrect: DialogComponent = ({ editor, props, close }) => {
  const [tab, setTab] = useState<"0" | "1" | "2">(String(Math.min(2, Math.max(0, num(obj(props).tab, 0)))) as "0" | "1" | "2");
  const [opts, setOpts] = useState<Record<Switch, boolean> | null>(null);
  const [lists, setLists] = useState<AcLists>({ entries: [], exceptions: [] });
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [showExceptions, setShowExceptions] = useState(false);
  const [exception, setException] = useState("");
  const [mathFilter, setMathFilter] = useState("");
  const [math, setMath] = useState<[string, string][]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const { run, error } = useRun(editor, close);
  useEffect(() => {
    void engine(editor, "tools.autocorrect", {}).then(
      (v) => {
        const o = obj(v);
        setOpts(Object.fromEntries(SWITCHES.map((k) => [k, bool(o[k])])) as Record<Switch, boolean>);
        setLists(acLists(v));
      },
      (e) => setMessage(errorText(e)),
    );
    void query<unknown>(editor, "math.symbols").then(
      (v) => setMath(arr<unknown>(v).map((r) => (Array.isArray(r) ? [str(r[0]), str(r[1])] : [str(obj(r).name), str(obj(r).char)]))),
      () => {},
    );
  }, [editor]);
  // A list change runs at once, as in Word; the options wait for OK.
  const change = async (params: Record<string, unknown>): Promise<boolean> => {
    try {
      setLists(acLists(await engine(editor, "tools.autocorrect", params)));
      setMessage(null);
      return true;
    } catch (e) {
      setMessage(errorText(e));
      return false;
    }
  };
  if (!opts) return <Sheet title="AutoCorrect" onCancel={close} error={message}><div className="kdxb-loading">Reading the options…</div></Sheet>;
  const sw = (k: Switch, label: string) => (
    <Row key={k}>
      <Check checked={opts[k]} onChange={(v) => setOpts({ ...opts, [k]: v })} label={label} />
    </Row>
  );
  const typed = from.trim().toLowerCase();
  const shown = lists.entries.filter((e) => !typed || e.from.toLowerCase().startsWith(typed)).slice(0, 500);
  const exists = lists.entries.some((e) => e.from === from);
  const same = lists.entries.some((e) => e.from === from && e.to === to);
  const known = lists.exceptions.includes(exception.trim().toLowerCase());
  const filter = mathFilter.trim().replace(/^\\+/, "");
  const mathRows = math.filter(([n]) => !filter || n.startsWith(filter));
  return (
    <Sheet title="AutoCorrect" size="lg" onCancel={close} onAccept={() => run("tools.autocorrect", opts)} error={error ?? message}>
      <Tabs value={tab} tabs={[{ value: "0", label: "AutoCorrect" }, { value: "1", label: "AutoFormat As You Type" }, { value: "2", label: "Math AutoCorrect" }]} onChange={setTab} />
      {tab === "0" && (
        <>
          <Section>
            {sw("twoInitialCaps", "Correct TWo INitial CApitals")}
            {sw("capSentences", "Capitalize first letter of sentences")}
            {sw("capCells", "Capitalize first letter of table cells")}
            {sw("capDays", "Capitalize names of days")}
            {sw("capsLock", "Correct accidental usage of cAPS LOCK key")}
            <Row>
              <Btn size="small" onClick={() => setShowExceptions(!showExceptions)}>Exceptions…</Btn>
            </Row>
          </Section>
          {showExceptions && (
            <Section title="Exceptions">
              {sw("autoAddFirstLetter", "Automatically add words to list (First Letter)")}
              {sw("autoAddInitialCaps", "Automatically add words to list (INitial CAps)")}
              <Row label="Don't capitalize after">
                <TextField value={exception} onChange={setException} />
                <Btn size="small" disabled={!exception.trim() || known} onClick={async () => (await change({ addException: exception })) && setException("")}>Add</Btn>
                <Btn size="small" disabled={!known} onClick={async () => (await change({ deleteException: exception })) && setException("")}>Delete</Btn>
              </Row>
              <div style={{ padding: "0 8px 8px" }}>
                <ListBox label="Exceptions" items={lists.exceptions.map((e) => ({ key: e, label: e }))} value={lists.exceptions.includes(exception) ? exception : null} onChange={setException} height={120} empty="(none)" />
              </div>
            </Section>
          )}
          <Section title="Replace text as you type">
            {sw("replaceText", "Replace text as you type")}
            <Row>
              <TextField value={from} onChange={setFrom} placeholder="Replace" aria-label="Replace" />
              <TextField value={to} onChange={setTo} placeholder="With" aria-label="With" />
            </Row>
            <div style={{ padding: "0 8px" }}>
              <ListBox
                label="Replacements"
                items={shown.map((e) => ({ key: e.from, label: e.from, detail: e.to }))}
                value={shown.some((e) => e.from === from) ? from : null}
                onChange={(k) => {
                  const e = shown.find((x) => x.from === k);
                  if (e) (setFrom(e.from), setTo(e.to));
                }}
                height={160}
                empty="(none)"
              />
            </div>
            <Row>
              <Btn size="small" disabled={!from.trim() || same} onClick={async () => (await change({ add: { from, to } })) && (setFrom(""), setTo(""))}>{exists ? "Replace" : "Add"}</Btn>
              <Btn size="small" disabled={!exists} onClick={async () => (await change({ delete: from })) && (setFrom(""), setTo(""))}>Delete</Btn>
            </Row>
          </Section>
        </>
      )}
      {tab === "1" && (
        <>
          <Section title="Replace as you type">
            {sw("smartQuotes", "“Straight quotes” with “smart quotes”")}
            {sw("fractions", "Fractions (1/2) with fraction character (½)")}
            {sw("ordinals", "Ordinals (1st) with superscript")}
            {sw("boldItalic", "*Bold* and _italic_ with real formatting")}
            {sw("dashes", "Hyphens (--) with dash (—)")}
            {sw("links", "Internet and network paths with hyperlinks")}
            {sw("doubleSpacePeriod", "Add a period with double-space")}
          </Section>
          <Section title="Apply as you type">
            {sw("bullets", "Automatic bulleted lists")}
            {sw("numbering", "Automatic numbered lists")}
            {sw("borderLines", "Border lines")}
            {sw("headingStyles", "Built-in Heading styles")}
          </Section>
          <Section title="Automatically as you type">{sw("tabIndent", "Set left- and first-indent with tabs and backspaces")}</Section>
        </>
      )}
      {tab === "2" && (
        <Section title="Math AutoCorrect" note="In equations, typing a name after a backslash replaces it with its symbol.">
          <Row label="Replace">
            <TextField value={mathFilter} onChange={setMathFilter} placeholder="\alpha" />
          </Row>
          <div style={{ padding: "0 8px 8px" }}>
            <ListBox label="Math symbols" items={mathRows.map(([n, c]) => ({ key: n, label: `\\${n}`, detail: c }))} value={null} onChange={() => {}} height={220} empty={math.length ? "(none)" : "The symbol list isn't available."} />
          </div>
        </Section>
      )}
    </Sheet>
  );
};

// ── Track Changes Options ───────────────────────────────────────────────

const INSERT_MARKS: Option<string>[] = [
  { value: "underline", label: "Underline" },
  { value: "doubleUnderline", label: "Double Underline" },
  { value: "bold", label: "Bold" },
  { value: "italic", label: "Italic" },
  { value: "strikethrough", label: "Strikethrough" },
  { value: "colorOnly", label: "Color only" },
  { value: "none", label: "None" },
];
const DELETE_MARKS: Option<string>[] = [
  { value: "none", label: "(none)" },
  { value: "colorOnly", label: "Color only" },
  { value: "bold", label: "Bold" },
  { value: "italic", label: "Italic" },
  { value: "underline", label: "Underline" },
  { value: "doubleUnderline", label: "Double Underline" },
  { value: "strikethrough", label: "Strikethrough" },
  { value: "hidden", label: "Hidden" },
  { value: "caret", label: "^" },
  { value: "hash", label: "#" },
  { value: "doubleStrikethrough", label: "Double Strikethrough" },
];
const MOVE_TO_MARKS = DELETE_MARKS.slice(0, 7);
const BALLOONS: Option<string>[] = [
  { value: "revisions", label: "Show revisions in balloons" },
  { value: "inline", label: "Show all revisions inline" },
  { value: "commentsAndFormatting", label: "Show only comments and formatting in balloons" },
];
const COMMENT_DISPLAYS: Option<string>[] = [
  { value: "margin", label: "In the margin" },
  { value: "selected", label: "Only for the selected text" },
];
const CHANGED_LINES: Option<string>[] = [
  { value: "outside", label: "Outside border" },
  { value: "left", label: "Left border" },
  { value: "right", label: "Right border" },
  { value: "none", label: "None" },
];

const TEXT_KEYS = ["balloons", "commentDisplay", "insertMark", "deleteMark", "changedLines", "moveFromMark", "moveToMark"] as const;
const BOOL_KEYS = ["comments", "ink", "insertionsDeletions", "formatting", "trackFormatting"] as const;
const COLOR_KEYS = ["insertColor", "deleteColor", "changedLinesColor", "moveFromColor", "moveToColor"] as const;
type TrackForm = Record<(typeof TEXT_KEYS)[number] | (typeof COLOR_KEYS)[number], string> & Record<(typeof BOOL_KEYS)[number], boolean>;

const hex = (v: unknown) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(str(v));
  return m ? m[1].toUpperCase() : "";
};

/** A colour: the automatic choice (empty) or a picked RRGGBB. */
function ColorRow({ label, value, auto, onChange }: { label: string; value: string; auto: string; onChange: (v: string) => void }) {
  return (
    <Row label={label}>
      <Choice value={value ? "custom" : "auto"} options={[{ value: "auto", label: auto }, { value: "custom", label: "Custom" }]} onChange={(v) => onChange(v === "auto" ? "" : value || "C00000")} />
      <input type="color" className="kdxb-refs-color" aria-label={`${label} colour`} disabled={!value} value={`#${value || "000000"}`} onChange={(e) => onChange(e.target.value.slice(1).toUpperCase())} />
    </Row>
  );
}

const TrackChangesOptions: DialogComponent = ({ editor, close }) => {
  const [f, setF] = useState<TrackForm | null>(null);
  const { run, error, setError } = useRun(editor, close);
  useEffect(() => {
    void engine(editor, "review.trackingOptions", {}).then(
      (v) => {
        const o = obj(v);
        const form = {} as TrackForm;
        for (const k of TEXT_KEYS) form[k] = str(o[k]);
        for (const k of BOOL_KEYS) form[k] = o[k] == null ? true : bool(o[k]);
        for (const k of COLOR_KEYS) form[k] = hex(o[k]);
        setF(form);
      },
      (e) => setError(errorText(e)),
    );
  }, [editor, setError]);
  if (!f) return <Sheet title="Track Changes Options" onCancel={close} error={error}><div className="kdxb-loading">Reading the options…</div></Sheet>;
  const set = (p: Partial<TrackForm>) => setF({ ...f, ...p });
  const accept = () => {
    const or = (c: string, auto: string) => c || auto;
    return run("review.trackingOptions", {
      ...Object.fromEntries(BOOL_KEYS.map((k) => [k, f[k]])),
      ...Object.fromEntries(TEXT_KEYS.map((k) => [k, f[k]])),
      insertColor: or(f.insertColor, "byAuthor"),
      deleteColor: or(f.deleteColor, "byAuthor"),
      changedLinesColor: or(f.changedLinesColor, "auto"),
      moveFromColor: or(f.moveFromColor, "byAuthor"),
      moveToColor: or(f.moveToColor, "byAuthor"),
    });
  };
  return (
    <Sheet title="Track Changes Options" size="lg" onCancel={close} onAccept={accept} error={error}>
      <Section title="Show">
        <div className="kdxb-refs-two">
          {(
            [
              ["comments", "Comments"],
              ["ink", "Ink"],
              ["insertionsDeletions", "Insertions and Deletions"],
              ["formatting", "Formatting"],
            ] as const
          ).map(([k, label]) => (
            <Row key={k}>
              <Check checked={f[k]} onChange={(v) => set({ [k]: v })} label={label} />
            </Row>
          ))}
        </div>
      </Section>
      <Section title="Balloons">
        <Row>
          <Radios value={f.balloons} options={BALLOONS} onChange={(balloons) => set({ balloons })} />
        </Row>
      </Section>
      <Section title="Comments">
        <Row>
          <Radios value={f.commentDisplay} options={COMMENT_DISPLAYS} onChange={(commentDisplay) => set({ commentDisplay })} />
        </Row>
      </Section>
      <Section title="Markup">
        <Row label="Insertions">
          <Choice value={f.insertMark} options={INSERT_MARKS} onChange={(insertMark) => set({ insertMark })} />
        </Row>
        <ColorRow label="Color" auto="By author" value={f.insertColor} onChange={(insertColor) => set({ insertColor })} />
        <Row label="Deletions">
          <Choice value={f.deleteMark} options={DELETE_MARKS} onChange={(deleteMark) => set({ deleteMark })} />
        </Row>
        <ColorRow label="Color" auto="By author" value={f.deleteColor} onChange={(deleteColor) => set({ deleteColor })} />
        <Row label="Changed lines">
          <Choice value={f.changedLines} options={CHANGED_LINES} onChange={(changedLines) => set({ changedLines })} />
        </Row>
        <ColorRow label="Color" auto="Automatic" value={f.changedLinesColor} onChange={(changedLinesColor) => set({ changedLinesColor })} />
      </Section>
      <Section title="Moves">
        <Row label="Moved from">
          <Choice value={f.moveFromMark} options={DELETE_MARKS} onChange={(moveFromMark) => set({ moveFromMark })} />
        </Row>
        <ColorRow label="Color" auto="By author" value={f.moveFromColor} onChange={(moveFromColor) => set({ moveFromColor })} />
        <Row label="Moved to">
          <Choice value={f.moveToMark} options={MOVE_TO_MARKS} onChange={(moveToMark) => set({ moveToMark })} />
        </Row>
        <ColorRow label="Color" auto="By author" value={f.moveToColor} onChange={(moveToColor) => set({ moveToColor })} />
      </Section>
      <Section>
        <Row>
          <Check checked={f.trackFormatting} onChange={(trackFormatting) => set({ trackFormatting })} label="Track formatting" />
        </Row>
      </Section>
    </Sheet>
  );
};

// ── Language ────────────────────────────────────────────────────────────

const LANGUAGES = [
  "en-US", "en-GB", "en-AU", "en-CA", "en-IN", "en-IE", "en-NZ", "en-ZA", "de-DE", "fr-FR", "es-ES", "es-MX", "es-419", "es-UY", "it-IT", "pt-BR",
  "pt-PT", "nl-NL", "sv-SE", "da-DK", "nb-NO", "fi-FI", "et-EE", "pl-PL", "cs-CZ", "uk-UA", "ru-RU", "sr-Cyrl-RS", "sr-Latn-RS", "el-GR", "tr-TR",
  "ja-JP", "zh-CN", "zh-TW", "ko-KR", "id-ID", "ar-SA", "he-IL",
];

export function languageName(tag: string): string {
  try {
    const names = new Intl.DisplayNames([typeof navigator !== "undefined" ? navigator.language : "en"], { type: "language" });
    return names.of(tag) ?? tag;
  } catch {
    return tag;
  }
}

const sameLanguage = (a: string, b: string) => a.toLowerCase() === b.toLowerCase() || (a.split("-").length === 1 && b.toLowerCase().startsWith(`${a.toLowerCase()}-`));

const Language: DialogComponent = ({ editor, close }) => {
  const extra = editor.state.format.extra ?? {};
  const initialLang = editor.state.format.lang || "en-US";
  const initialNoProof = bool(extra.noProof);
  const [lang, setLang] = useState(initialLang);
  const [noProof, setNoProof] = useState(initialNoProof);
  const [touched, setTouched] = useState(false);
  const [detect, setDetect] = useState(bool(extra.detectLanguage));
  const [whole, setWhole] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const { run, error, setError } = useRun(editor, close);
  const list = useMemo(() => {
    const tags = LANGUAGES.some((t) => sameLanguage(initialLang, t)) ? LANGUAGES : [...LANGUAGES, initialLang];
    return tags.map((t) => ({ key: t, label: languageName(t), detail: t })).sort((a, b) => a.label.localeCompare(b.label));
  }, [initialLang]);
  const picked = list.find((l) => sameLanguage(lang, l.key))?.key ?? null;
  const accept = () => {
    if (!whole) return run("review.language", { lang, noProof, detect });
    // Whole document: send only what changed, so runs that differ elsewhere are kept.
    const v: Record<string, unknown> = { scope: "document", detect };
    if (lang !== initialLang || !touched) v.lang = lang;
    if (touched) v.noProof = noProof;
    return run("review.language", v);
  };
  const setDefault = async () => {
    try {
      setError(null);
      await engine(editor, "review.language", { lang, default: true, detect });
      setStatus(`${languageName(lang)} is now the document's default language.`);
    } catch (e) {
      setError(errorText(e));
    }
  };
  return (
    <Sheet title="Language" onCancel={close} onAccept={accept} error={error} start={<Btn onClick={() => void setDefault()}>Set As Default</Btn>}>
      <Section title={whole ? "Mark the whole document as" : "Mark selected text as"}>
        <ListBox label="Languages" items={list} value={picked} onChange={setLang} height={240} />
      </Section>
      <Section>
        <Row>
          <Check checked={noProof} onChange={(v) => (setNoProof(v), setTouched(true))} label="Do not check spelling or grammar" />
        </Row>
        <Row>
          <Check checked={detect} onChange={setDetect} label="Detect language automatically" />
        </Row>
        <Row>
          <Check checked={whole} onChange={setWhole} label="Apply to the whole document" />
        </Row>
      </Section>
      {status && <div className="kdxb-note">{status}</div>}
    </Sheet>
  );
};

dialog("compare", compareDialog(false), { "review.compare": lacks("path", "text") });
dialog("combine", compareDialog(true), { "review.combine": lacks("path", "text") });
dialog("autoCorrect", AutoCorrect, { "tools.autocorrect": noSettings });
dialog("trackChangesOptions", TrackChangesOptions, { "review.trackingOptions": noSettings });
dialog("language", Language, { "review.language": noSettings });
