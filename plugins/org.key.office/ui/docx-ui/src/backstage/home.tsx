// File › Home, New and Open (egui backstage/home.rs, new_page.rs).
import { useEffect, useMemo, useState } from "react";
import type { EditorController } from "../state/editor";
import { Btn, engine, useAsync } from "../dialogs/b/kit";
import { clearRecent, ErrorLine, fileName, folderOf, Heading, Icon, OPEN_FILTERS, Page, readPref, readRecent, removeRecent, writePref } from "./shared";

export interface FilePageProps {
  editor: EditorController;
  go: (page: string) => void;
  /** Opens a file (asks to save first when needed). */
  openPath: (path: string) => Promise<void>;
  /** Makes a new document from a built-in template id or a template file path. */
  newDocument: (template?: string) => Promise<void>;
  error: string | null;
}

/** Built-in templates in gallery order (egui TEMPLATES): label and `file.new` id. */
export const TEMPLATES: [string, string][] = [
  ["Blank document", "blank"],
  ["Sample document", "sample"],
  ["Letter", "letter"],
  ["Résumé", "resume"],
  ["Report", "report"],
];
const HOME_TEMPLATES = 4;

/** A page sketch for a template (illustrative: the real template opens on click). */
function TemplateThumb({ id }: { id: string }) {
  const lines = (top: number, n: number, left = 14, right = 14, gap = 6) =>
    Array.from({ length: n }, (_, i) => <i key={`${top}-${i}`} style={{ top: `${top + i * gap}%`, left: `${left}%`, right: `${i === n - 1 ? right + 18 : right}%` }} />);
  switch (id) {
    case "blank":
      return <div className="kbs-thumb" data-blank />;
    case "letter":
      return (
        <div className="kbs-thumb">
          <i data-k="accent" style={{ top: "9%", left: "60%", right: "14%" }} />
          <i style={{ top: "13%", left: "60%", right: "20%" }} />
          <i style={{ top: "22%", left: "14%", right: "56%" }} />
          <i style={{ top: "26%", left: "14%", right: "62%" }} />
          <i style={{ top: "36%", left: "14%", right: "70%" }} />
          {lines(42, 5)}
          {lines(76, 3)}
          <i style={{ top: "92%", left: "14%", right: "68%" }} />
        </div>
      );
    case "resume":
      return (
        <div className="kbs-thumb">
          <i data-k="title" style={{ top: "9%", left: "14%", right: "40%" }} />
          <i data-k="accent" style={{ top: "16%", left: "14%", right: "52%" }} />
          <i data-k="accent" style={{ top: "26%", left: "14%", right: "70%", height: 4 }} />
          {lines(31, 3)}
          <i data-k="accent" style={{ top: "52%", left: "14%", right: "70%", height: 4 }} />
          {lines(57, 4)}
          <i data-k="accent" style={{ top: "84%", left: "14%", right: "70%", height: 4 }} />
          {lines(89, 1)}
        </div>
      );
    case "report":
      return (
        <div className="kbs-thumb">
          <i data-k="block" style={{ top: 0, left: 0, right: 0, height: "38%", background: "var(--kbs-paper-accent)", borderRadius: 0 }} />
          <i data-k="title" style={{ top: "46%", left: "14%", right: "28%", height: 9 }} />
          <i style={{ top: "54%", left: "14%", right: "44%" }} />
          {lines(66, 4)}
        </div>
      );
    case "sample":
      return (
        <div className="kbs-thumb">
          <i data-k="title" style={{ top: "10%", left: "14%", right: "34%" }} />
          {lines(19, 4)}
          <i data-k="accent" style={{ top: "47%", left: "14%", right: "50%", height: 4 }} />
          {lines(53, 3)}
          <i data-k="block" style={{ top: "74%", left: "14%", right: "14%", height: "14%", background: "var(--kbs-paper-line)" }} />
        </div>
      );
    default:
      return (
        <div className="kbs-thumb">
          <span className="kbs-thumb-icon"><Icon name="doc" size={40} /></span>
        </div>
      );
  }
}

function Templates({ items, onPick, busy }: { items: { id: string; label: string; detail?: string; thumb?: string }[]; onPick: (id: string) => void; busy: boolean }) {
  return (
    <div className="kbs-templates">
      {items.map((t) => (
        <button key={t.id} type="button" className="kbs-template" disabled={busy} onClick={() => onPick(t.id)} title={t.detail ?? t.label}>
          <TemplateThumb id={t.thumb ?? t.id} />
          <span>
            {t.label}
            {t.detail && <small>{t.detail}</small>}
          </span>
        </button>
      ))}
    </div>
  );
}

function greeting(): string {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

/** The recent documents list; `shown` caps it (Options › Advanced). */
function RecentList({ openPath, limit, filter = "" }: { openPath: (path: string) => Promise<void>; limit?: number; filter?: string }) {
  const [list, setList] = useState(readRecent);
  const q = filter.trim().toLowerCase();
  const shown = list.filter((p) => !q || p.toLowerCase().includes(q)).slice(0, limit ?? readPref("recentCount", 25));
  if (!shown.length) return <div className="kbs-list"><div className="kbs-empty">{q ? "No recent documents match." : "Documents you open will show up here."}</div></div>;
  return (
    <>
      <div className="kbs-list" role="list">
        {shown.map((path) => (
          <div
            key={path}
            className="kbs-recent"
            role="listitem"
            tabIndex={0}
            title={path}
            onClick={() => void openPath(path)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void openPath(path);
              if (e.key === "Delete" || e.key === "Backspace") {
                removeRecent(path);
                setList(readRecent());
              }
            }}
          >
            <Icon name="doc" size={18} />
            <span>
              <strong>{fileName(path)}</strong>
              <small>{folderOf(path)}</small>
            </span>
            <button
              type="button"
              aria-label={`Remove ${fileName(path)} from the list`}
              title="Remove from list"
              onClick={(e) => {
                e.stopPropagation();
                removeRecent(path);
                setList(readRecent());
              }}
            >
              <Icon name="close" size={12} />
            </button>
          </div>
        ))}
      </div>
      <div className="kbs-more">
        <Btn
          variant="ghost"
          size="small"
          onClick={() => {
            clearRecent();
            setList([]);
          }}
        >
          Clear unpinned documents
        </Btn>
      </div>
    </>
  );
}

export function HomePage({ go, openPath, newDocument, error }: FilePageProps) {
  const [busy, setBusy] = useState(false);
  const pick = async (id: string) => {
    setBusy(true);
    try {
      await newDocument(id);
    } finally {
      setBusy(false);
    }
  };
  const cards = TEMPLATES.slice(0, HOME_TEMPLATES).map(([label, id]) => ({ id, label }));
  return (
    <Page title={greeting()}>
      <ErrorLine error={error} />
      <Heading aside={<Btn variant="ghost" size="small" onClick={() => go("new")}>More templates <Icon name="chevronRight" size={10} /></Btn>}>New</Heading>
      <Templates items={cards} onPick={(id) => void pick(id)} busy={busy} />
      <Heading>Recent</Heading>
      <RecentList openPath={openPath} limit={readPref("recentCount", 25)} />
    </Page>
  );
}

interface PersonalTemplate {
  label: string;
  title: string | null;
  path: string;
  category: string;
  modified: string | null;
}

export function NewPage({ editor, newDocument, error }: FilePageProps) {
  const [query, setQuery] = useState(() => readPref("newQuery", ""));
  const [busy, setBusy] = useState(false);
  useEffect(() => writePref("newQuery", query), [query]);
  const personal = useAsync(() => engine<{ dir: string | null; templates: PersonalTemplate[]; truncated?: boolean }>(editor, "file.listTemplates", {}), []);
  const q = query.trim().toLowerCase();
  const builtIn = TEMPLATES.filter(([label, id]) => !q || id.includes(q) || label.toLowerCase().includes(q)).map(([label, id]) => ({ id, label }));
  const mine = useMemo(
    () => (personal.data?.templates ?? []).filter((p) => !q || [p.label, p.category, p.title ?? ""].some((s) => s.toLowerCase().includes(q))),
    [personal.data, q],
  );
  const categories = [...new Set(mine.map((p) => p.category))];
  const pick = async (template: string) => {
    setBusy(true);
    try {
      await newDocument(template);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Page title="New">
      <ErrorLine error={error} />
      <label className="kbs-search">
        <Icon name="search" size={14} />
        <input type="search" placeholder="Search for templates" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search for templates" data-autofocus />
      </label>
      {!builtIn.length && !mine.length && <div className="kbs-empty">No templates match your search.</div>}
      {builtIn.length > 0 && <Templates items={builtIn} onPick={(id) => void pick(id)} busy={busy} />}
      {personal.data?.dir && (!q || mine.length > 0) && (
        <>
          <Heading aside={<Btn variant="ghost" size="small" title={personal.data.dir} onClick={personal.reload}>Refresh</Btn>}>Personal</Heading>
          <ErrorLine error={personal.error} />
          {!personal.data.templates.length ? (
            <p className="kbs-muted">
              Templates you save in your templates folder show up here.
              <br />
              <span className="kbs-faint kbs-path">{personal.data.dir}</span>
            </p>
          ) : (
            categories.map((c) => (
              <section key={c || "_"} style={{ marginTop: 14 }}>
                {categories.length > 1 && <h3 className="kbs-stack-label">{c || "Personal templates"}</h3>}
                <Templates
                  busy={busy}
                  items={mine.filter((p) => p.category === c).map((p) => ({ id: p.path, label: p.title || p.label, detail: p.title ? p.label : undefined, thumb: "personal" }))}
                  onPick={(path) => void pick(path)}
                />
              </section>
            ))
          )}
        </>
      )}
    </Page>
  );
}

export function OpenPage({ editor, openPath, error }: FilePageProps) {
  const [filter, setFilter] = useState("");
  const [own, setOwn] = useState<string | null>(null);
  const browse = async () => {
    setOwn(null);
    const files = editor.host.files;
    if (!files) {
      setOwn("Opening files needs Key's file dialogs.");
      return;
    }
    const path = await files.open({ filters: OPEN_FILTERS });
    if (path) await openPath(path);
  };
  return (
    <Page title="Open">
      <ErrorLine error={error ?? own} />
      <div className="kbs-actions" style={{ marginBottom: 26 }}>
        <button type="button" className="kbs-action" onClick={() => void browse()} data-autofocus>
          <span><Icon name="folder" size={18} /></span>
          <span>
            <strong>Browse…</strong>
            <small>Word, OpenDocument, RTF, web pages, Markdown and text</small>
          </span>
        </button>
      </div>
      <div className="kbs-list-head">
        <h2 style={{ flex: 1, margin: 0, font: "600 15px/1.3 var(--kx-font-display)" }}>Recent</h2>
        <label className="kbs-search" style={{ margin: 0, width: 240, height: 26 }}>
          <Icon name="search" size={13} />
          <input type="search" placeholder="Filter" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter recent documents" />
        </label>
      </div>
      <RecentList openPath={openPath} filter={filter} />
    </Page>
  );
}
