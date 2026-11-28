// Word's own bibliography sources: Source Manager, Create Source, Edit Source (egui dialogs_refs/sources.rs).
// Not Key citations (those are the citations part's).
import { useEffect, useState } from "react";
import type { DialogComponent, EditorController } from "../../../state/editor";
import { Btn, Check, Choice, ListBox, Row, Section, Sheet, TextField, arr, dialog, engine, errorText, noSettings, obj, str } from "../kit";

type Source = Record<string, string> & { tag: string; kind: string };

const SOURCE_TYPES: [string, string, [string, string][]][] = [
  ["book", "Book", [["author", "Author"], ["title", "Title"], ["year", "Year"], ["city", "City"], ["publisher", "Publisher"]]],
  ["bookSection", "Book Section", [["author", "Author"], ["title", "Title"], ["journal", "Book Title"], ["year", "Year"], ["pages", "Pages"], ["city", "City"], ["publisher", "Publisher"]]],
  ["article", "Journal Article", [["author", "Author"], ["title", "Title"], ["journal", "Journal Name"], ["year", "Year"], ["volume", "Volume"], ["pages", "Pages"]]],
  ["periodical", "Article in a Periodical", [["author", "Author"], ["title", "Title"], ["journal", "Periodical Title"], ["year", "Year"], ["month", "Month"], ["day", "Day"], ["pages", "Pages"]]],
  ["conference", "Conference Proceedings", [["author", "Author"], ["title", "Title"], ["journal", "Conference Name"], ["year", "Year"], ["pages", "Pages"], ["city", "City"], ["publisher", "Publisher"]]],
  ["report", "Report", [["author", "Author"], ["title", "Title"], ["year", "Year"], ["publisher", "Publisher"], ["city", "City"]]],
  ["website", "Web Site", [["author", "Author"], ["title", "Name of Web Page"], ["journal", "Name of Web Site"], ["year", "Year"], ["month", "Month"], ["day", "Day"], ["url", "URL"]]],
  ["film", "Film", [["author", "Author"], ["title", "Title"], ["publisher", "Production Company"], ["year", "Year"]]],
  ["other", "Miscellaneous", [["author", "Author"], ["title", "Title"], ["year", "Year"], ["city", "City"], ["publisher", "Publisher"]]],
];

const ALL_FIELDS: [string, string][] = [
  ["author", "Author"],
  ["editor", "Editor"],
  ["title", "Title"],
  ["journal", "Container Title"],
  ["year", "Year"],
  ["month", "Month"],
  ["day", "Day"],
  ["city", "City"],
  ["publisher", "Publisher"],
  ["edition", "Edition"],
  ["volume", "Volume"],
  ["issue", "Issue"],
  ["pages", "Pages"],
  ["url", "URL"],
  ["doi", "DOI"],
  ["accessed", "Accessed on"],
];

function fieldsFor(kind: string, showAll: boolean): [string, string][] {
  const own = SOURCE_TYPES.find(([k]) => k === kind)?.[2] ?? SOURCE_TYPES[0][2];
  const v = [...own];
  if (showAll) v.push(...ALL_FIELDS.filter(([k]) => !own.some(([o]) => o === k)));
  v.push(["tag", "Tag name"]);
  return v;
}

function toSource(v: unknown): Source {
  const o = obj(v);
  const s: Record<string, string> = {};
  for (const [k, val] of Object.entries(o)) s[k] = str(val);
  return { ...s, tag: str(o.tag), kind: str(o.kind, "book") };
}

function rowText(s: Source): string {
  const who = (s.corporate ?? "").trim() || s.author || "";
  return `${s.tag} — ${[who, s.title, s.year].filter(Boolean).join("; ")}`;
}

/** Create / Edit Source. `cite`: insert a citation of the new source on OK (Insert Citation › Add New Source…). */
function SourceSheet({ editor, initial, edit, cite, onCancel, onDone }: { editor: EditorController; initial?: Source; edit: boolean; cite: boolean; onCancel: () => void; onDone: () => void }) {
  const [src, setSrc] = useState<Source>(initial ?? { tag: "", kind: "book" });
  const [showAll, setShowAll] = useState(false);
  const [corporate, setCorporate] = useState(!!(initial?.corporate ?? "").trim());
  const [error, setError] = useState<string | null>(null);
  const finished = (): Source => {
    const s = { ...src };
    if (corporate) s.author = "";
    else s.corporate = "";
    return s;
  };
  const accept = async () => {
    try {
      setError(null);
      if (cite) await engine(editor, "references.citation", { source: finished() });
      else await engine(editor, "references.sources", { add: finished() });
      onDone();
    } catch (e) {
      setError(errorText(e));
    }
  };
  return (
    <Sheet title={edit ? "Edit Source" : "Create Source"} onCancel={onCancel} onAccept={accept} error={error}>
      <Section>
        <Row label="Type of Source">
          <Choice value={src.kind} options={SOURCE_TYPES.map(([value, label]) => ({ value, label }))} onChange={(kind) => setSrc({ ...src, kind })} />
        </Row>
      </Section>
      <Section title="Bibliography fields">
        {fieldsFor(src.kind, showAll).map(([key0, label0]) => {
          const [key, label] = key0 === "author" && corporate ? ["corporate", "Corporate Author"] : [key0, label0];
          const hint = key === "author" ? "Last, First; Last, First" : key === "tag" ? "Made from the author and year when empty" : undefined;
          return (
            <div key={key0}>
              <Row label={label}>
                <TextField value={src[key] ?? ""} placeholder={hint} disabled={edit && key === "tag"} onChange={(v) => setSrc({ ...src, [key]: v })} />
              </Row>
              {(key === "author" || key === "corporate") && (
                <Row>
                  <Check checked={corporate} onChange={setCorporate} label="Corporate Author" />
                </Row>
              )}
            </div>
          );
        })}
      </Section>
      <Section>
        <Row>
          <Check checked={showAll} onChange={setShowAll} label="Show All Bibliography Fields" />
        </Row>
      </Section>
    </Sheet>
  );
}

const SourceManager: DialogComponent = ({ editor, close }) => {
  const [sources, setSources] = useState<Source[]>([]);
  const [picked, setPicked] = useState<number | null>(null);
  const [child, setChild] = useState<{ edit?: Source } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = async (params: Record<string, unknown> = {}) => {
    try {
      setError(null);
      const list = arr(await engine(editor, "references.sources", params)).map(toSource);
      setSources(list);
      setPicked((p) => (p != null && p < list.length ? p : null));
    } catch (e) {
      setError(errorText(e));
    }
  };
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const tag = picked != null ? sources[picked]?.tag : undefined;
  const files = editor.host.files;
  const importFile = async () => {
    const path = await files?.open({ filters: [{ name: "Word bibliography", extensions: ["xml"] }] });
    if (path) await load({ import: path });
  };
  const insert = async () => {
    if (!tag) return;
    try {
      await engine(editor, "references.citation", { tag });
      close();
    } catch (e) {
      setError(errorText(e));
    }
  };
  return (
    <>
      <Sheet
        title="Source Manager"
        size="lg"
        onCancel={close}
        cancelLabel="Close"
        error={error}
        extra={<Btn variant="primary" disabled={!tag} onClick={() => void insert()}>Insert Citation</Btn>}
        start={
          <>
            <Btn onClick={() => setChild({})}>New…</Btn>
            <Btn disabled={!files} title={files ? undefined : "Importing needs Key's file picker"} onClick={() => void importFile()}>Import…</Btn>
          </>
        }
      >
        <Section title="Sources in this document">
          <ListBox label="Sources" items={sources.map((s, i) => ({ key: i, label: rowText(s), detail: s.kind }))} value={picked} onChange={setPicked} onActivate={() => tag && setChild({ edit: sources[picked!] })} height={260} empty="No sources yet." />
        </Section>
        <Section>
          <Row>
            <Btn size="small" disabled={!tag} onClick={() => picked != null && setChild({ edit: sources[picked] })}>Edit…</Btn>
            <Btn
              size="small"
              variant="danger"
              disabled={!tag}
              onClick={() => {
                void load({ remove: tag });
                setPicked(null);
              }}
            >
              Delete
            </Btn>
          </Row>
        </Section>
      </Sheet>
      {child && (
        <SourceSheet
          editor={editor}
          initial={child.edit}
          edit={!!child.edit}
          cite={false}
          onCancel={() => setChild(null)}
          onDone={() => {
            setChild(null);
            void load();
          }}
        />
      )}
    </>
  );
};

/** Create Source opened by itself (Insert Citation › Add New Source…) inserts a citation of the new source. */
const CreateSource: DialogComponent = ({ editor, close }) => <SourceSheet editor={editor} edit={false} cite onCancel={close} onDone={close} />;

const EditSource: DialogComponent = ({ editor, props, close }) => {
  const tag = str(obj(props).tag);
  const [src, setSrc] = useState<Source | null>(null);
  useEffect(() => {
    void engine(editor, "references.sources", {}).then(
      (list) => {
        const found = arr(list).map(toSource).find((s) => s.tag === tag);
        if (found) setSrc(found);
        else close();
      },
      () => close(),
    );
  }, [editor, tag, close]);
  if (!src) return null;
  return <SourceSheet editor={editor} initial={src} edit cite={false} onCancel={close} onDone={close} />;
};

dialog("sourceManager", SourceManager, { "references.sources": noSettings });
dialog("createSource", CreateSource, { "references.citation": (p) => !obj(p).tag && !obj(p).source });
dialog("editSource", EditSource);
