// A document's Info in Key's inspector, in place of the editor's File › Info page: its
// properties (title, subject, author, keywords, category, comments: edited here, saved with the
// document as it autosaves), statistics, dates and where it is kept, and protection (restrict
// editing, encrypt with a password). Read and changed through the office actions
// (`document.info`, `document.setProperties`: main/office-actions.ts, plugins/org.key.office/crates/key-office/actions),
// which name a Word document's and a deck's properties alike and count a deck's words on its
// slides and in its notes, so it shows what is in the tab now. A deck's Info is the same: its
// properties, then its slides (hidden ones, sections), the words on its slides and in its
// notes, its dates and where it is kept.
import { useEffect, useRef, useState } from "react";
import type { EditorController } from "@key/docx-ui";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { documentEditor, onDocumentEditors } from "./editors";
import "./document-info.css";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";

type Info = {
  path?: string | null;
  pages?: number;
  /** Decks: slides, hidden slides, sections, and the words on slides and in notes. */
  slides?: number;
  hiddenSlides?: number;
  sections?: number;
  notesWords?: number;
  slidesWithNotes?: number;
  words?: number;
  paragraphs?: number;
  comments?: number;
  encrypted?: boolean;
  properties?: Record<string, unknown>;
};

/** Label and property (`document.info`'s `properties`, `document.setProperties`' parameter). */
const PROPS: [string, string][] = [
  ["Title", "title"],
  ["Subject", "subject"],
  ["Author", "author"],
  ["Keywords", "keywords"],
  ["Category", "category"],
  ["Comments", "comments"],
];
const isDeck = (editor: EditorController) => typeof (editor as unknown as { deck?: unknown }).deck === "object";

/** The document's Info (`document.info`). */
const documentInfo = (editor: EditorController) => bridge().officeAction<Info>("document.info", { doc: editor.state.doc });

const text = (v: unknown) => (typeof v === "string" ? v : "");
const errorText = (e: unknown) => String(e instanceof Error ? e.message : e).replace(/^Error: /, "");

async function run<T>(editor: EditorController, id: string, params?: unknown): Promise<T> {
  const { value, patch } = (await editor.client.run("cmd.run", { doc: editor.state.doc, id, params } as never)) as { value: T; patch: never };
  editor.apply(patch);
  return value;
}

function useEditor(viewId: string) {
  const [editor, setEditor] = useState(() => documentEditor(viewId));
  useEffect(() => {
    setEditor(documentEditor(viewId));
    return onDocumentEditors(() => setEditor(documentEditor(viewId)));
  }, [viewId]);
  return editor;
}

export default function DocumentInfo({ viewId }: { viewId: string }) {
  const editor = useEditor(viewId);
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState("");
  const load = () => {
    if (!editor) return;
    void documentInfo(editor)
      .then((i) => setInfo(i ?? {}))
      .catch((e) => setError(errorText(e)));
  };
  // Again when the document changes (its words, pages, the name it was saved under).
  useEffect(() => {
    setInfo(null);
    load();
    if (!editor) return;
    let timer = 0;
    const off = editor.onPatch(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(load, 800);
    });
    return () => {
      window.clearTimeout(timer);
      off();
    };
  }, [editor]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!editor) return null;
  return (
    <section className="kx-inspector-section kx-doc-info" aria-label={isDeck(editor) ? "Presentation info" : "Document info"}>
      <h4>{isDeck(editor) ? "Presentation" : "Document"}</h4>
      {info ? <Properties key={editor.state.doc} editor={editor} info={info} onSaved={load} /> : <div className="kx-skeleton-line" />}
      {info && <Statistics info={info} />}
      {info && !isDeck(editor) && <Protection editor={editor} encrypted={!!info.encrypted} onChanged={load} />}
      {error && <p className="kx-doc-info-error" role="alert">{error}</p>}
    </section>
  );
}

function Properties({ editor, info, onSaved }: { editor: EditorController; info: Info; onSaved(): void }) {
  const props = info.properties ?? {};
  const [draft, setDraft] = useState<Record<string, string>>(() => Object.fromEntries(PROPS.map(([, key]) => [key, text(props[key])])));
  const [error, setError] = useState("");
  const pending = useRef<Record<string, string>>({});
  const timer = useRef(0);
  const flush = async () => {
    window.clearTimeout(timer.current);
    const change = pending.current;
    pending.current = {};
    if (!Object.keys(change).length) return;
    try {
      // Its patch reaches the editor as the host's `doc.patch` event.
      await bridge().officeAction("document.setProperties", { doc: editor.state.doc, ...change });
      setError("");
      onSaved();
    } catch (e) {
      setError(errorText(e));
    }
  };
  useEffect(() => () => void flush(), []); // eslint-disable-line react-hooks/exhaustive-deps
  const edit = (key: string, value: string) => {
    setDraft((d) => ({ ...d, [key]: value }));
    pending.current[key] = value;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), 600);
  };
  return (
    <div className="kx-doc-props">
      {PROPS.map(([label, key]) => (
        <label key={key} className="kx-field-row">
          <span>{label}</span>
          <input value={draft[key] ?? ""} placeholder={`Add ${label.toLowerCase()}`} spellCheck={false} onChange={(e) => edit(key, e.target.value)} onBlur={() => void flush()} aria-label={label} />
        </label>
      ))}
      {error && <p className="kx-doc-info-error" role="alert">{error}</p>}
    </div>
  );
}

function Statistics({ info }: { info: Info }) {
  const props = info.properties ?? {};
  const when = (v: unknown) => {
    const d = new Date(text(v));
    return text(v) && !Number.isNaN(d.getTime()) ? d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "";
  };
  const deck = info.slides !== undefined;
  const rows: [string, string][] = deck ? [
    ["Slides", info.slides?.toLocaleString() ?? ""],
    ["Hidden slides", info.hiddenSlides ? info.hiddenSlides.toLocaleString() : ""],
    ["Sections", info.sections ? info.sections.toLocaleString() : ""],
    ["Words", info.words?.toLocaleString() ?? ""],
    ["Words in notes", info.notesWords?.toLocaleString() ?? ""],
    ["Slides with notes", info.slidesWithNotes?.toLocaleString() ?? ""],
    ["Created", when(props.created)],
    ["Modified", when(props.modified)],
    ["Last saved by", text(props.lastModifiedBy)],
  ] : [
    ["Pages", info.pages?.toLocaleString() ?? ""],
    ["Words", info.words?.toLocaleString() ?? ""],
    ["Paragraphs", info.paragraphs?.toLocaleString() ?? ""],
    ["Comments", info.comments ? info.comments.toLocaleString() : ""],
    ["Created", when(props.created)],
    ["Modified", when(props.modified)],
    ["Last saved by", text(props.lastModifiedBy)],
  ];
  const path = info.path ?? "";
  return (
    <div className="kx-inspector-facts kx-doc-stats">
      {rows
        .filter(([, v]) => v)
        .map(([label, value]) => (
          <p key={label}>
            <span>{label}</span>
            {value}
          </p>
        ))}
      <p>
        <span>Where</span>
        {path ? (
          <button className="kx-doc-path" title={`${path} · Show in Finder`} onClick={() => void shellUi.revealPath(path)}>
            {path.replace(/^\/Users\/[^/]+/, "~")}
          </button>
        ) : (
          "Not saved yet"
        )}
      </p>
    </div>
  );
}

function Protection({ editor, encrypted, onChanged }: { editor: EditorController; encrypted: boolean; onChanged(): void }) {
  const [form, setForm] = useState<{ a: string; b: string } | null>(null);
  const [error, setError] = useState("");
  const act = async (id: string, params: unknown) => {
    try {
      setError("");
      await run(editor, id, params);
      onChanged();
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    }
  };
  return (
    <div className="kx-doc-protect">
      <p className="kx-doc-protect-state">
        <Icon name="lock" size={12} />
        {encrypted ? "A password is needed to open this document." : "Anyone can open and change this document."}
      </p>
      {form ? (
        <div className="kx-doc-password">
          <input type="password" placeholder="Password" value={form.a} onChange={(e) => setForm({ ...form, a: e.target.value })} autoComplete="new-password" aria-label="Password" autoFocus />
          <input type="password" placeholder="Again" value={form.b} onChange={(e) => setForm({ ...form, b: e.target.value })} autoComplete="new-password" aria-label="Password again" />
          <p className="kx-doc-note">A lost password can't be recovered.</p>
          <div className="kx-doc-actions">
            <button onClick={() => setForm(null)}>Cancel</button>
            <button disabled={!form.a || form.a !== form.b} onClick={() => void act("file.encrypt", { password: form.a }).then((ok) => ok && setForm(null))}>
              Encrypt
            </button>
          </div>
        </div>
      ) : (
        <div className="kx-doc-actions">
          <button onClick={() => editor.togglePane("restrictEditing", true)}>Restrict Editing…</button>
          <button onClick={() => setForm({ a: "", b: "" })}>{encrypted ? "Change Password…" : "Encrypt…"}</button>
          {encrypted && <button onClick={() => void act("file.encrypt", { password: null })}>Remove Password</button>}
        </div>
      )}
      {error && <p className="kx-doc-info-error" role="alert">{error}</p>}
    </div>
  );
}
