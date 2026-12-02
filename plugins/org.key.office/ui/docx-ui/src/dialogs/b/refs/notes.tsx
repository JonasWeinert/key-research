// Footnote and Endnote (egui dialogs_notes.rs): location, format, scope; Convert; Insert with a custom mark.
import { useEffect, useRef, useState } from "react";
import type { DialogComponent } from "../../../state/editor";
import { Btn, Choice, NumField, Radios, Row, Section, Sheet, TextField, dialog, engine, errorText, noSettings, num, obj, str, type Option } from "../kit";

const FORMATS: Option<string>[] = [
  { value: "decimal", label: "1, 2, 3, …" },
  { value: "lowerLetter", label: "a, b, c, …" },
  { value: "upperLetter", label: "A, B, C, …" },
  { value: "lowerRoman", label: "i, ii, iii, …" },
  { value: "upperRoman", label: "I, II, III, …" },
];

type Pair<T> = [T, T];
interface NoteForm {
  endnote: boolean;
  pos: Pair<string>;
  fmt: Pair<string>;
  start: Pair<number>;
  restart: Pair<string>;
  mark: string;
  whole: boolean;
}

const DEFAULTS: NoteForm = {
  endnote: false,
  pos: ["pageBottom", "docEnd"],
  fmt: ["decimal", "lowerRoman"],
  start: [1, 1],
  restart: ["continuous", "continuous"],
  mark: "",
  whole: true,
};

function params(f: NoteForm) {
  const k = f.endnote ? 1 : 0;
  return { kind: f.endnote ? "endnote" : "footnote", pos: f.pos[k], numFmt: f.fmt[k], numStart: f.start[k], numRestart: f.restart[k], scope: f.whole ? "document" : "section" };
}

const NoteOptions: DialogComponent = ({ editor, props, close }) => {
  const [f, setF] = useState<NoteForm>({ ...DEFAULTS, endnote: obj(props).kind === "endnote" });
  const [error, setError] = useState<string | null>(null);
  const [convert, setConvert] = useState(false);
  const menu = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    void engine(editor, "references.noteOptions", {}).then(
      (v) => {
        const o = obj(v);
        const s = (kind: string, k: string, d: string) => str(obj(o[kind])[k], d);
        const n = (kind: string) => Math.min(32767, Math.max(1, num(obj(o[kind]).numStart, 1)));
        setF((f) => ({
          ...f,
          pos: [s("footnote", "pos", "pageBottom"), s("endnote", "pos", "docEnd")],
          fmt: [s("footnote", "numFmt", "decimal"), s("endnote", "numFmt", "lowerRoman")],
          start: [n("footnote"), n("endnote")],
          restart: [s("footnote", "numRestart", "continuous"), s("endnote", "numRestart", "continuous")],
        }));
      },
      (e) => setError(errorText(e)),
    );
  }, [editor]);
  useEffect(() => {
    if (!convert) return;
    const off = (e: MouseEvent) => !menu.current?.contains(e.target as Node) && setConvert(false);
    document.addEventListener("mousedown", off);
    return () => document.removeEventListener("mousedown", off);
  }, [convert]);
  const k = f.endnote ? 1 : 0;
  const setK = <K extends "pos" | "fmt" | "start" | "restart">(key: K, v: NoteForm[K][number]) => {
    const next = [...f[key]] as NoteForm[K];
    next[k] = v;
    setF({ ...f, [key]: next });
  };
  const run = async (steps: [string, unknown][], keepOpen: boolean) => {
    try {
      setError(null);
      for (const [id, p] of steps) await engine(editor, id, p);
      if (!keepOpen) close();
    } catch (e) {
      setError(errorText(e));
    }
  };
  const restarts: Option<string>[] = [
    { value: "continuous", label: "Continuous" },
    { value: "eachSect", label: "Restart each section" },
    ...(f.endnote ? [] : [{ value: "eachPage", label: "Restart each page" }]),
  ];
  return (
    <Sheet
      title="Footnote and Endnote"
      onCancel={close}
      acceptLabel={f.endnote ? "Insert Endnote" : "Insert Footnote"}
      onAccept={() => run([["references.noteOptions", params(f)], [f.endnote ? "references.endnote" : "references.footnote", { mark: f.mark.trim() }]], false)}
      error={error}
      extra={<Btn onClick={() => void run([["references.noteOptions", params(f)]], true)}>Apply</Btn>}
    >
      <Section title="Location">
        <Row>
          <Radios value={f.endnote ? 1 : 0} options={[{ value: 0, label: "Footnotes" }, { value: 1, label: "Endnotes" }]} onChange={(v) => setF({ ...f, endnote: v === 1 })} />
          <span className="kdxb-stack">
            <Choice value={f.pos[0]} disabled={f.endnote} options={[{ value: "pageBottom", label: "Bottom of page" }, { value: "beneathText", label: "Below text" }]} onChange={(v) => setF({ ...f, pos: [v, f.pos[1]] })} />
            <Choice value={f.pos[1]} disabled={!f.endnote} options={[{ value: "sectEnd", label: "End of section" }, { value: "docEnd", label: "End of document" }]} onChange={(v) => setF({ ...f, pos: [f.pos[0], v] })} />
          </span>
        </Row>
        <Row>
          <span ref={menu} className="kdxb-refs-menu">
            <Btn size="small" onClick={() => setConvert(!convert)}>Convert…</Btn>
            {convert && (
              <div role="menu">
                {[
                  ["endnote", "Convert all footnotes to endnotes"],
                  ["footnote", "Convert all endnotes to footnotes"],
                  ["swap", "Swap footnotes and endnotes"],
                ].map(([to, label]) => (
                  <button
                    key={to}
                    role="menuitem"
                    onClick={() => {
                      setConvert(false);
                      void run([["references.convertNotes", { to }]], true);
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </span>
        </Row>
      </Section>
      <Section title="Format">
        <Row label="Number format">
          <Choice value={f.fmt[k]} options={FORMATS} onChange={(v) => setK("fmt", v)} />
        </Row>
        <Row label="Custom mark">
          <TextField value={f.mark} maxLength={10} onChange={(mark) => setF({ ...f, mark })} wide={false} style={{ width: 90 }} />
        </Row>
        <Row label="Start at">
          <NumField value={f.start[k]} min={1} max={32767} digits={0} width={64} onChange={(v) => setK("start", Math.round(v))} />
        </Row>
        <Row label="Numbering">
          <Choice value={f.restart[k]} options={restarts} onChange={(v) => setK("restart", v)} />
        </Row>
      </Section>
      <Section title="Apply changes">
        <Row label="Apply changes to">
          <Choice value={f.whole ? "document" : "section"} options={[{ value: "document", label: "Whole document" }, { value: "section", label: "This section" }]} onChange={(v) => setF({ ...f, whole: v === "document" })} />
        </Row>
      </Section>
    </Sheet>
  );
};

dialog("noteOptions", NoteOptions, { "references.noteOptions": noSettings });
