import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { onLibraryChanged } from "../../../apps/key-office/apps/key/src/renderer/library-nav";
import { useEffect, useState } from "react";
import type { LibrarySource } from "./LibraryHome";
import { notesChanged } from "../../../apps/key-office/apps/key/src/renderer/note-events";
import { useSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { useNotesOn } from "../../../apps/key-office/apps/key/src/renderer/note-editing";
import type { CanvasItems } from "../../org.key.canvas/ui/api";
import { useLibraryStatus } from "../../../apps/key-office/apps/key/src/renderer/status-poll";
import { ActivityBanner } from "../../../apps/key-office/apps/key/src/renderer/contributions/search";
import { ModelDownloadCard } from "../../../apps/key-office/apps/key/src/renderer/model-progress";
import { Icon, type IconName } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { bridge, shortCreators, type Source, type SourcePage } from "../../../apps/key-office/apps/key/src/renderer/library-api";

const STATUS: Record<string, string> = { ready: "indexed", pending: "queued", missing: "needs_source", skipped: "reference" };
/** Home cards reuse the reader's source shape; non-PDF items open in the library instead. */
function toCard(item: Source, workspaceId: string): LibrarySource & { kind: string } {
  const hash = item.fileHash ?? item.id;
  return {
    kind: item.kind,
    documentId: hash,
    documentHash: hash,
    title: item.title || "Untitled",
    pageCount: item.pageCount ?? 0,
    status: STATUS[item.indexStatus] ?? item.indexStatus,
    year: item.year,
    authors: shortCreators(item.creators) ? [shortCreators(item.creators)] : [],
    completed: item.indexedChunks,
    total: item.indexTotal,
    workspaceId,
  };
}

type Workspace = { id: string; name: string; icon?: string; root: string };
type Counts = { all: number; searchable: number; processing: number; attention: number };

const greeting = (hour: number) =>
  hour < 5 ? "Good evening" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
// Stable cover tint per document; the palette lives in native.css tokens.
const coverTone = (hash: string) => (parseInt(hash.slice(0, 6), 16) || 0) % 6;
const byline = (source: LibrarySource) => {
  const who = source.authors?.[0] ?? "";
  return [who, source.year].filter(Boolean).join(" · ");
};
function statusChip(source: LibrarySource) {
  if (source.status === "indexed") return { tone: "ready", label: "Searchable" };
  if (["failed", "needs_source", "no_text"].includes(source.status))
    return { tone: "attention", label: source.status === "no_text" ? "No text" : "Needs attention" };
  if (source.status === "paused") return { tone: "idle", label: "Paused" };
  if (source.status === "reference") return { tone: "idle", label: "Reference" };
  if (source.status === "queued") return { tone: "idle", label: "Queued" };
  return { tone: "busy", label: "Indexing" };
}

export default function HomeView({
  workspaces,
  active,
  invoke,
  openContent,
  openSource,
  importSources,
  refreshKey,
}: {
  workspaces: Workspace[];
  active: boolean;
  invoke: <T>(
    command: string,
    args?: Record<string, unknown>,
    workspaceId?: string,
  ) => Promise<T>;
  /** Opens content in this window (ui.content.open). */
  openContent: (content: Record<string, unknown>) => void;
  openSource: (source: LibrarySource) => void;
  importSources: (workspaceId: string) => void;
  refreshKey?: number;
}) {
  const [choice, setChoice] = useState("");
  // Until the user picks one here, Home follows the library they used last.
  let remembered = "";
  try {
    remembered = localStorage.getItem("key.library.last") ?? "";
  } catch {}
  const workspace =
    workspaces.find((w) => w.id === choice) || workspaces.find((w) => w.id === remembered) || workspaces[0];
  const [recent, setRecent] = useState<(LibrarySource & { kind: string })[]>([]);
  const [summary, setSummary] = useState<{ total: number; counts?: Counts }>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const now = new Date();
  useEffect(() => {
    setRecent([]);
    setSummary(undefined);
  }, [workspace?.id]);
  // The status poll's counts move when sources arrive or finish indexing anywhere (an import,
  // Zotero sync, a lookup in the background); the recent list follows them.
  const libraryStatus = useLibraryStatus(invoke, workspace?.id, active);
  const counts = libraryStatus?.counts;
  const stamp = counts ? `${counts.all}:${counts.ready}:${counts.indexing}:${counts.attention}` : "";
  const [revision, setRevision] = useState(0);
  useEffect(() => onLibraryChanged(() => setRevision((r) => r + 1)), []);
  // Sources added by any route (an import, the local API, MCP, a lookup) announce themselves on
  // these channels; Home follows them itself rather than waiting for the next status poll.
  useEffect(() => {
    if (!active || !workspace) return;
    const id = workspace.id;
    const on = bridge()?.on;
    if (!on) return;
    const bump = (payload: unknown) => {
      const scoped = (payload as { workspaceId?: string } | undefined)?.workspaceId;
      if (!scoped || scoped === id) setRevision((r) => r + 1);
    };
    const offs = [on("library-sources-changed", bump), on("library-changed", bump)];
    return () => offs.forEach((off) => off());
  }, [active, workspace?.id]);
  useEffect(() => {
    if (!active || !workspace) return;
    let current = true;
    setError("");
    setLoading(true);
    libraryAction("library.source.list", { workspaceId: workspace.id, limit: 6, offset: 0, sort: "added", descending: true })
      .then((page) => {
        if (!current) return;
        setRecent(page.items.map((item) => toCard(item, workspace.id)));
        setSummary({
          total: page.counts.all,
          counts: { all: page.counts.all, searchable: page.counts.ready, processing: page.counts.indexing, attention: page.counts.attention },
        });
      })
      .catch((e) => {
        if (current) setError(String(e));
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [workspace?.id, active, invoke, refreshKey, stamp, revision]);
  const total = summary?.total ?? 0,
    searchable = summary?.counts?.searchable ?? recent.filter((d) => d.status === "indexed").length;
  // New canvas is org.key.canvas's (its seam); not offered while it is off.
  const canvases = useSeam<CanvasItems>("org.key.canvas.items");
  // New note is org.key.notes's; not offered while it is off.
  const notes = useNotesOn();
  const actions: ({ label: string; hint: string; icon: IconName; tone: string; run: () => void; disabled?: boolean } | false)[] = [
    {
      label: "Import PDFs",
      hint: "Add papers from your Mac",
      icon: "upload",
      tone: "blue",
      disabled: !workspace,
      run: () => workspace && importSources(workspace.id),
    },
    !!canvases && {
      label: "New canvas",
      hint: "Map sources and ideas",
      icon: "canvas",
      tone: "indigo",
      disabled: !workspace,
      run: async () => {
        if (!workspace) return;
        const canvas = await canvases.create(workspace.id);
        openContent({ section: "canvas", workspaceId: workspace.id, canvasId: canvas.id, title: canvas.title });
      },
    },
    notes && {
      label: "New note",
      hint: "Capture a quick thought",
      icon: "note",
      tone: "amber",
      disabled: !workspace,
      run: async () => {
        if (!workspace) return;
        const note = await libraryAction("note.save", { workspaceId: workspace.id, id: null, sourceId: null, title: "", body: "" });
        notesChanged();
        openContent({ section: "note", workspaceId: workspace.id, noteId: note.id, title: "" });
      },
    },
    {
      label: "Sources",
      hint: "Browse your library",
      icon: "books",
      tone: "green",
      run: () => openContent({ section: "sources", workspaceId: workspace?.id }),
    },
  ];
  return (
    <section className="kx-home" aria-label="Home">
      <div className="kx-home-inner">
        <header className="kx-home-hero">
          <div>
            <p className="kx-eyebrow">
              {now.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}
            </p>
            <h1>{greeting(now.getHours())}</h1>
            <p className="kx-home-sub">
              {!workspace
                ? "Add a workspace to start your library."
                : summary
                  ? total
                    ? `${total.toLocaleString()} source${total === 1 ? "" : "s"} in ${workspace.name} · ${searchable.toLocaleString()} ready to search`
                    : `${workspace.name} is ready for its first source.`
                  : `Opening ${workspace.name}…`}
            </p>
          </div>
          {workspaces.length > 1 && (
            <label className="kx-pill-select">
              <span className="kx-visually-hidden">Workspace</span>
              <select
                id="home-workspace"
                value={workspace?.id || ""}
                onChange={(e) => setChoice(e.target.value)}
              >
                {workspaces.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
              <Icon name="chevronUpDown" size={13} />
            </label>
          )}
        </header>
        <div className="kx-home-actions">
          {actions.filter((a) => a !== false).map((a) => (
            <button key={a.label} disabled={a.disabled} onClick={a.run} data-tone={a.tone}>
              <span className="kx-tile-icon">
                <Icon name={a.icon} size={17} />
              </span>
              <strong>{a.label}</strong>
              <span>{a.hint}</span>
            </button>
          ))}
        </div>
        <ModelDownloadCard invoke={invoke} workspaceId={workspace?.id} active={active} />
        <ActivityBanner status={libraryStatus} onPause={(paused) => workspace && void libraryAction("search.index.control", { workspaceId: workspace.id, action: paused ? "pause" : "resume" })} />
        <div className="kx-section-head">
          <h2>Recently updated</h2>
          <button
            className="kx-link-button"
            onClick={() => openContent({ section: "sources" })}
          >
            Browse all sources
            <Icon name="arrowRight" size={13} />
          </button>
        </div>
        {error ? (
          <p className="kx-inline-error" role="alert">
            {error}
          </p>
        ) : loading && !recent.length ? (
          <div className="kx-cover-grid" role="status" aria-label="Loading sources">
            {Array.from({ length: 4 }, (_, i) => (
              <div key={i} className="kx-cover-card kx-skeleton">
                <span className="kx-cover" />
                <span className="kx-skeleton-line" />
                <span className="kx-skeleton-line short" />
              </div>
            ))}
          </div>
        ) : recent.length ? (
          <ul className="kx-cover-grid">
            {recent.map((source) => {
              const chip = statusChip(source);
              return (
                <li key={source.documentHash}>
                  <button
                    className="kx-cover-card"
                    onClick={() =>
                      source.kind === "pdf"
                        ? openSource(source)
                        : openContent({ section: "sources", workspaceId: workspace?.id })
                    }
                    title={source.title}
                  >
                    <span className="kx-cover" data-tone={coverTone(source.documentHash)} aria-hidden="true">
                      <span className="kx-cover-kind">{source.kind === "pdf" ? "PDF" : source.kind[0].toUpperCase() + source.kind.slice(1)}</span>
                      <span className="kx-cover-title">{source.title.replace(/\.pdf$/i, "").replace(/_+/g, " ")}</span>
                      {source.pageCount > 0 && <span className="kx-cover-pages">{source.pageCount} pp.</span>}
                    </span>
                    <strong>{source.title}</strong>
                    <span className="kx-cover-meta">
                      <span className="kx-status-dot" data-tone={chip.tone} />
                      {byline(source) || chip.label}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="kx-empty-hero">
            <span className="kx-empty-icon">
              <Icon name="books" size={22} />
            </span>
            <h3>Your library starts here</h3>
            <p>Import a PDF to read, annotate and search it. Your sources stay in your workspace on this Mac.</p>
            {workspace && (
              <button className="kx-button-primary" onClick={() => importSources(workspace.id)}>
                <Icon name="upload" size={14} />
                Import PDFs…
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
