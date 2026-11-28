// Index, Mark Index Entry and Mark Citation (egui dialogs_refs/index.rs; Mark Citation from the engine's
// references.markCitation, which egui ran without a dialog).
import { useEffect, useState } from "react";
import type { DialogComponent } from "../../../state/editor";
import { Btn, Check, Choice, NumField, Radios, Row, Section, Sheet, TextField, dialog, engine, errorText, lacks, noSettings, num, obj, useRun } from "../kit";
import { Floating, LEADERS, SampleCard, arg, bodyField, has, type SampleLine } from "./common";
import { refTargets } from "./crossref";

interface IndexForm {
  kind: "indented" | "runIn";
  columns: number;
  rightAlign: boolean;
  leader: string;
  headings: boolean;
}

function indexSample(f: IndexForm): SampleLine[] {
  const v: SampleLine[] = [];
  if (f.headings) v.push({ level: 0, text: "A", page: "" });
  if (f.kind === "runIn") v.push({ level: 0, text: "Atmosphere: Ionosphere, 4; Mesosphere", page: "3" });
  else v.push({ level: 0, text: "Atmosphere", page: "1" }, { level: 1, text: "Ionosphere", page: "3" }, { level: 1, text: "Mesosphere", page: "4" });
  return v;
}

const Index: DialogComponent = ({ editor, close }) => {
  // Word's defaults for a new index: indented, two columns, letter headings.
  const [f, setF] = useState<IndexForm>({ kind: "indented", columns: 2, rightAlign: false, leader: "dot", headings: true });
  const [child, setChild] = useState(false);
  const { run, error } = useRun(editor, close);
  useEffect(() => {
    void bodyField(editor, "INDEX").then((found) => {
      if (!found) return;
      const field = found.field;
      setF({
        kind: has(field, "r") ? "runIn" : "indented",
        columns: Math.min(4, Math.max(1, parseInt(arg(field, "c") ?? "1", 10) || 1)),
        rightAlign: (arg(field, "e") ?? "").includes("\t"),
        leader: "dot",
        headings: has(field, "h"),
      });
    });
  }, [editor]);
  const set = (p: Partial<IndexForm>) => setF({ ...f, ...p });
  return (
    <>
      <Sheet
        title="Index"
        onCancel={close}
        onAccept={() => run("references.index", { type: f.kind, columns: f.columns, rightAlign: f.rightAlign, tabLeader: f.leader, headings: f.headings })}
        error={error}
        start={<Btn onClick={() => setChild(true)}>Mark Entry…</Btn>}
      >
        <SampleCard lines={indexSample(f)} right={f.rightAlign} leader={f.rightAlign ? f.leader : "none"} />
        <Section>
          <Row label="Type">
            <Radios inline value={f.kind} options={[{ value: "indented", label: "Indented" }, { value: "runIn", label: "Run-in" }]} onChange={(kind) => set({ kind })} />
          </Row>
          <Row label="Columns">
            <NumField value={f.columns} min={1} max={4} digits={0} width={48} onChange={(v) => set({ columns: Math.round(v) })} />
          </Row>
          <Row>
            <Check checked={f.rightAlign} onChange={(rightAlign) => set({ rightAlign })} label="Right align page numbers" />
          </Row>
          <Row label="Tab leader" disabled={!f.rightAlign}>
            <Choice value={f.leader} options={LEADERS} disabled={!f.rightAlign} onChange={(leader) => set({ leader })} />
          </Row>
          <Row>
            <Check checked={f.headings} onChange={(headings) => set({ headings })} label="Letter headings" />
          </Row>
        </Section>
      </Sheet>
      {child && <MarkEntry editor={editor} close={() => setChild(false)} />}
    </>
  );
};

const MarkEntry: DialogComponent = ({ editor, close }) => {
  const [entry, setEntry] = useState((editor.state.selection.text ?? "").trim());
  const [subentry, setSubentry] = useState("");
  const [option, setOption] = useState<"see" | "page" | "range">("page");
  const [see, setSee] = useState("See ");
  const [bookmarks, setBookmarks] = useState<string[]>([]);
  const [bookmark, setBookmark] = useState("");
  const [bold, setBold] = useState(false);
  const [italic, setItalic] = useState(false);
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null);
  useEffect(() => {
    void refTargets(editor, "bookmark").then(
      (list) => {
        const shown = list.filter((b) => !b.startsWith("_"));
        setBookmarks(shown);
        setBookmark((b) => b || shown[0] || "");
      },
      () => {},
    );
  }, [editor]);
  const can = entry.trim() !== "";
  const mark = async (all: boolean) => {
    const v: Record<string, unknown> = { entry: entry.trim(), subentry: subentry.trim(), bold, italic, all };
    if (option === "see") v.crossReference = see.trim();
    if (option === "range") v.bookmark = bookmark;
    if (all) v.text = entry.trim();
    try {
      const r = await engine(editor, "references.markEntry", v);
      setMessage({ text: all ? `${num(obj(r).marked)} entries marked.` : "Entry marked.", failed: false });
    } catch (e) {
      setMessage({ text: errorText(e), failed: true });
    }
  };
  return (
    <Floating
      title="Mark Index Entry"
      onClose={close}
      error={message?.failed ? message.text : null}
      footer={
        <>
          <Btn disabled={!can} onClick={() => void mark(true)}>Mark All</Btn>
          <Btn variant="primary" disabled={!can} onClick={() => void mark(false)}>Mark</Btn>
        </>
      }
    >
      <Section title="Index">
        <Row label="Main entry">
          <TextField value={entry} onChange={setEntry} data-autofocus />
        </Row>
        <Row label="Subentry">
          <TextField value={subentry} onChange={setSubentry} />
        </Row>
      </Section>
      <Section title="Options">
        <Row>
          <Radios
            value={option}
            options={[
              { value: "see", label: "Cross-reference" },
              { value: "page", label: "Current page" },
              { value: "range", label: "Page range", disabled: bookmarks.length === 0 },
            ]}
            onChange={setOption}
          />
        </Row>
        <Row label="See" disabled={option !== "see"}>
          <TextField value={see} onChange={setSee} disabled={option !== "see"} />
        </Row>
        <Row label="Bookmark" disabled={option !== "range"}>
          <Choice value={bookmark} options={bookmarks.map((b) => ({ value: b, label: b }))} disabled={option !== "range"} onChange={setBookmark} />
        </Row>
      </Section>
      <Section title="Page number format">
        <Row>
          <Check checked={bold} onChange={setBold} label="Bold" />
          <Check checked={italic} onChange={setItalic} label="Italic" />
        </Row>
      </Section>
      {message && !message.failed && <div className="kdxb-note">{message.text}</div>}
    </Floating>
  );
};

const MarkCitation: DialogComponent = ({ editor, close }) => {
  const [entry, setEntry] = useState((editor.state.selection.text ?? "").trim());
  const { run, error } = useRun(editor, close);
  return (
    <Sheet title="Mark Citation" size="sm" onCancel={close} onAccept={() => run("references.markCitation", { entry: entry.trim() })} acceptLabel="Mark" acceptDisabled={!entry.trim()} error={error}>
      <Section note="The table of authorities lists each marked citation.">
        <Row label="Long citation">
          <TextField value={entry} onChange={setEntry} data-autofocus />
        </Row>
      </Section>
    </Sheet>
  );
};

dialog("index", Index, { "references.index": noSettings });
dialog("markEntry", MarkEntry, { "references.markEntry": lacks("entry") });
dialog("markCitation", MarkCitation, { "references.markCitation": lacks("entry") });
