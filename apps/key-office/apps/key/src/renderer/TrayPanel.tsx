// The menu bar panel (main/tray-panel.ts does the work): one field on top. Typing finds sources in
// every library, each with Copy citation, Copy reference and Open in Key; a pasted DOI or link is
// added to the chosen workspace; other text can be saved as a note. With the field empty: what Key
// is doing now, what needs you, the newest sources and the connected apps.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon, type IconName } from "./icons";
import { ActionMark, Waiting } from "./motion";
import { identifierKind } from "../shared/identifier-kind";
import type { PanelSource, PanelState } from "../main/tray-panel";
import type { AddOutcome } from "../main/add-identifier";
import "./token.css";
import "./add-sheet.css";
import "./tray-panel.css";

type Bridge = {
  trayPanel<T = unknown>(op: string, payload?: unknown): Promise<T>;
  on(event: string, callback: (value: unknown) => void): () => void;
};
const bridge = () => (window as unknown as { key: Bridge }).key;
const call = <T,>(op: string, payload?: unknown) => bridge().trayPanel(op, payload) as Promise<T>;
const message = (e: unknown) => String((e as Error)?.message ?? e).replace(/^.*?Error: /, "");

const KIND_ICON: Record<string, IconName> = { pdf: "filePdf", web: "globe", video: "video", audio: "audio", image: "image", book: "book", reference: "reference" };
const kindIcon = (kind?: string): IconName => KIND_ICON[kind ?? ""] ?? "doc";

type Notice = { text: string; mark?: "copied" | "saved"; error?: boolean };

// Identifiers in the field, read and shown as the Add sheet shows them
// (plugins/org.key.library/ui/add-identifiers.tsx): each one a token, looked up and added, then
// its full text looked for, with its progress in the panel.
type IdKind = "doi" | "arxiv" | "pmid" | "pmcid" | "isbn" | "url";
type TokState = "ready" | "looking" | "finding" | "added" | "exists" | "notFound" | "invalid" | "failed";
interface Tok {
  id: number;
  kind: IdKind;
  value: string;
  state: TokState;
  workspaceId?: string;
  sourceId?: string;
  title?: string;
  message?: string;
  /** What Find PDF said, once it ran. */
  fullText?: string;
  pdf?: boolean;
}
interface FindPdfResult {
  status: "attached" | "hasFile" | "browser" | "notFound";
  savedPage?: boolean;
  via?: string;
  browser?: string;
  browserRoute?: { reason: string; message: string };
}
const KIND: Record<IdKind, { label: string; icon: IconName }> = {
  doi: { label: "DOI", icon: "doi" },
  arxiv: { label: "arXiv", icon: "doi" },
  pmid: { label: "PMID", icon: "doi" },
  pmcid: { label: "PMCID", icon: "doi" },
  isbn: { label: "ISBN", icon: "isbn" },
  url: { label: "Link", icon: "link" },
};
const STATUS: Record<Exclude<TokState, "ready">, { label: string; icon: IconName; tone: string }> = {
  looking: { label: "Looking it up…", icon: "sync", tone: "busy" },
  finding: { label: "Finding the full text…", icon: "fullText", tone: "busy" },
  added: { label: "Added", icon: "check", tone: "ok" },
  exists: { label: "Already in the library", icon: "books", tone: "info" },
  notFound: { label: "Not found", icon: "notFound", tone: "muted" },
  invalid: { label: "Not an identifier", icon: "warning", tone: "muted" },
  failed: { label: "Couldn’t look it up", icon: "warning", tone: "warn" },
};
const busyState = (t: Tok) => t.state === "looking" || t.state === "finding";
const isLink = (text: string) => /^https?:\/\/\S+$/i.test(text.trim());
const queryText = (t: Pick<Tok, "kind" | "value">) => (t.kind === "arxiv" ? `arXiv:${t.value}` : t.kind === "pmid" ? `PMID ${t.value}` : t.kind === "isbn" ? `ISBN ${t.value}` : t.value);
const sameTok = (a: Pick<Tok, "kind" | "value">, b: Pick<Tok, "kind" | "value">) => a.kind === b.kind && a.value.toLowerCase() === b.value.toLowerCase();
function fullTextMessage(r: FindPdfResult) {
  if (r.status === "attached") return r.via === "browser" ? `PDF found through ${r.browser ?? "your browser"}` : "Open-access PDF found";
  if (r.status === "hasFile") return "Has its file already";
  if (r.status === "browser" && r.browserRoute?.reason === "not-connected") return "No free PDF. Connect your browser in Settings › Library access to fetch it there.";
  if (r.status === "browser" && r.savedPage) return "No PDF. The publisher's page is kept as the full text.";
  if (r.status === "browser") return r.browserRoute?.message || "No PDF came from the publisher's page. Open the source in Key to try there.";
  return "No PDF found";
}
const FIND_PDF_KEY = "key.tray.findPdf";
/** Lookups at once, as in the Add sheet. */
const AT_ONCE = 2;

export default function TrayPanel() {
  const [state, setState] = useState<PanelState>();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PanelSource[]>([]);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const [more, setMore] = useState(false);
  const [tokens, setTokens] = useState<Tok[]>([]);
  const tokensRef = useRef(tokens);
  tokensRef.current = tokens;
  const [flagged, setFlagged] = useState(false);
  const [findPdf, setFindPdf] = useState(() => localStorage.getItem(FIND_PDF_KEY) !== "0");
  const nextId = useRef(1);
  const field = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLElement>(null);

  const load = useCallback(() => void call<PanelState>("state").then(setState, () => {}), []);
  useEffect(() => {
    load();
    // Each time the panel comes up: a fresh field and fresh state.
    return bridge().on("tray-panel-shown", () => {
      // Adds still running stay, with their progress.
      if (tokensRef.current.some(busyState)) return void load();
      setTokens([]);
      setFlagged(false);
      setQuery("");
      setResults([]);
      setNotice(undefined);
      setMore(false);
      setSelected(0);
      load();
      field.current?.focus();
    });
  }, [load]);

  // The window takes the panel's height.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const fit = () => void call("resize", { height: el.offsetHeight }).catch(() => {});
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    fit();
    return () => observer.disconnect();
  }, []);

  const q = query.trim();
  const adding = tokens.length > 0;
  const identifier = adding ? null : identifierKind(q);
  // Search from two characters, once typing pauses.
  useEffect(() => {
    setSelected(0);
    if (adding || identifier || q.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    let current = true;
    const timer = setTimeout(() => {
      void call<PanelSource[]>("search", { text: q })
        .then((found) => current && setResults(found), () => current && setResults([]))
        .finally(() => current && setSearching(false));
    }, 220);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [q, identifier, adding]);

  const workspaceName = state?.workspaces.find((w) => w.id === state.workspaceId)?.name ?? "";
  const done = (n: Notice, close = true) => {
    setNotice(n);
    if (close) setTimeout(() => void call("hide"), 900);
  };
  const copy = (s: PanelSource, mode: "in-text" | "reference") =>
    void call<string>("copy", { workspaceId: s.workspaceId, sourceId: s.sourceId, mode }).then(
      (text) => done({ text: mode === "in-text" ? `Copied ${text}` : "Copied the reference.", mark: "copied" }),
      (e) => done({ text: message(e), error: true }, false),
    );
  const open = (s: PanelSource) => void call("open", s).catch((e) => done({ text: message(e), error: true }, false));
  const patch = (id: number, change: Partial<Tok>) => {
    tokensRef.current = tokensRef.current.map((t) => (t.id === id ? { ...t, ...change } : t));
    setTokens(tokensRef.current);
  };
  /** Reads `text` as the Add sheet does: recognised pieces become tokens, the rest stays typed.
   *  With `whole`, nothing changes unless all of it is recognised. */
  const read = async (text: string, whole = false) => {
    if (!text.trim()) return tokensRef.current;
    const pasted = await call<{ text: string; identifier: { kind: IdKind; value: string } | null }[]>("read", { workspaceId: state?.workspaceId, text }).catch(() => []);
    const found: Pick<Tok, "kind" | "value">[] = [];
    const rest: string[] = [];
    for (const p of pasted ?? []) {
      if (p.identifier) found.push(p.identifier);
      else if (isLink(p.text)) found.push({ kind: "url", value: p.text.trim() });
      else rest.push(p.text);
    }
    if (!found.length || (whole && rest.length)) return tokensRef.current;
    const fresh: Tok[] = [];
    for (const f of found) if (![...tokensRef.current, ...fresh].some((t) => sameTok(t, f))) fresh.push({ id: nextId.current++, ...f, state: "ready" });
    tokensRef.current = [...tokensRef.current, ...fresh];
    setTokens(tokensRef.current);
    setQuery(rest.join(" "));
    setFlagged(rest.length > 0);
    return tokensRef.current;
  };
  // A DOI or link typed (not pasted) becomes a token once typing pauses.
  useEffect(() => {
    if (!identifier) return;
    const timer = setTimeout(() => void read(query), 450);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identifier, query]);

  const addOne = async (t: Tok, workspaceId: string) => {
    patch(t.id, { state: "looking", workspaceId, message: undefined });
    try {
      const out = await call<AddOutcome>("add", { workspaceId, text: queryText(t), kind: t.kind, findPdf: false });
      patch(t.id, { state: out.status, sourceId: out.sourceId, title: out.title, message: out.message, pdf: out.pdf });
      if (out.status === "added" && out.sourceId && findPdf && !out.pdf) {
        patch(t.id, { state: "finding" });
        const r = await call<FindPdfResult>("find-pdf", { workspaceId, sourceId: out.sourceId, title: out.title ?? "" }).catch((e) => ({ status: "notFound", error: message(e) }) as FindPdfResult);
        patch(t.id, { state: "added", pdf: r.status === "attached", fullText: fullTextMessage(r) });
      }
    } catch (e) {
      patch(t.id, { state: "failed", message: message(e) });
    }
  };
  const add = async () => {
    if (busy || !state?.workspaceId) return;
    const workspaceId = state.workspaceId;
    setNotice(undefined);
    const all = query.trim() ? await read(query) : tokensRef.current;
    const waiting = all.filter((t) => t.state === "ready" || t.state === "failed");
    if (!waiting.length) return;
    setBusy(true);
    let next = 0;
    const worker = async () => {
      while (next < waiting.length) await addOne(waiting[next++], workspaceId);
    };
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, waiting.length) }, worker));
    setBusy(false);
  };
  const saveNote = () => {
    if (busy || !q || !state?.workspaceId) return;
    setBusy(true);
    void call("note", { workspaceId: state.workspaceId, text: query })
      .then(() => done({ text: `Saved as a note in ${workspaceName}.`, mark: "saved" }), (e) => done({ text: message(e), error: true }, false))
      .finally(() => setBusy(false));
  };
  const chooseWorkspace = (workspaceId: string) => void call<PanelState>("workspace", { workspaceId }).then(setState, () => {});

  // Rows the arrow keys move through: the sources shown, then "Save as a note" while searching.
  const sources = adding ? [] : q ? results : (state?.recent ?? []);
  const noteRow = !adding && !!q && !identifier && !searching;
  const rowCount = sources.length + (noteRow ? 1 : 0);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      if (more) setMore(false);
      else if (adding && !tokens.some(busyState)) (setTokens([]), setQuery(""), setFlagged(false));
      else if (query) setQuery("");
      else void call("hide");
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (rowCount) setSelected((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + rowCount) % rowCount);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (adding || identifier) return void add();
      const s = sources[selected];
      if (s) return e.metaKey || e.ctrlKey ? open(s) : copy(s, "in-text");
      if (noteRow && selected === sources.length) saveNote();
    }
  };

  const sourceRow = (s: PanelSource, i: number, showWorkspace: boolean) => (
    <div key={`${s.workspaceId}:${s.sourceId}`} className={`kx-tray-row kx-tray-source${i === selected ? " is-selected" : ""}`} onMouseEnter={() => setSelected(i)}>
      <Icon name={kindIcon(s.kind)} />
      <span className="kx-tray-text">
        <b>{s.title}</b>
        <small>{[s.byline, showWorkspace ? s.workspaceName : ""].filter(Boolean).join(" · ")}</small>
      </span>
      <span className="kx-tray-acts">
        <button type="button" title="Copy citation (↩)" aria-label="Copy citation" onClick={() => copy(s, "in-text")}>
          <Icon name="cite" />
        </button>
        <button type="button" title="Copy reference" aria-label="Copy reference" onClick={() => copy(s, "reference")}>
          <Icon name="copy" />
        </button>
        <button type="button" title="Open in Key (⌘↩)" aria-label="Open in Key" onClick={() => open(s)}>
          <Icon name="external" />
        </button>
      </span>
    </div>
  );

  let body: React.ReactNode;
  if (adding || identifier) {
    const ready = tokens.filter((t) => t.state === "ready" || t.state === "failed").length;
    const done = tokens.filter((t) => t.state !== "ready");
    body = (
      <>
        <h6>Add to {workspaceName || "your library"}</h6>
        {!adding ? (
          <p className="kx-tray-empty">
            <Waiting kind="details" size={14} label="Reading" /> Reading…
          </p>
        ) : (
          <>
            {flagged && !!q && <p className="kx-tray-empty">“{q}” isn't a DOI, PMID, PMCID, arXiv ID, ISBN or link. Edit it or remove it.</p>}
            <div className="kx-tray-addbar">
              <label className="kx-check">
                <input
                  type="checkbox"
                  checked={findPdf}
                  onChange={(e) => {
                    setFindPdf(e.target.checked);
                    localStorage.setItem(FIND_PDF_KEY, e.target.checked ? "1" : "0");
                  }}
                />
                Find the full text
              </label>
              <span />
              <button type="button" className="kx-tray-btn is-primary" disabled={busy || !ready || !state?.workspaceId} onClick={() => void add()}>
                {busy ? "Adding…" : ready > 1 ? `Add ${ready}` : "Add"}
                {!busy && <kbd>↩</kbd>}
              </button>
            </div>
            {!!done.length && (
              <ul className="kx-identifier-results kx-tray-ids" aria-live="polite">
                {done.map((t) => {
                  const st = STATUS[t.state as Exclude<TokState, "ready">];
                  return (
                    <li key={t.id} data-status={t.state} data-tone={st.tone}>
                      {busyState(t) ? <Waiting kind={t.state === "finding" ? "reading" : "details"} size={13} label={st.label} /> : <Icon name={st.icon} size={13} />}
                      <span className="kx-tray-text">
                        <b>{t.title || t.value}</b>
                        <small>{[`${KIND[t.kind].label} ${t.value}`, busyState(t) ? st.label : t.message || st.label, t.fullText ?? (t.state === "added" && t.pdf ? "with PDF" : "")].filter(Boolean).join(" · ")}</small>
                      </span>
                      {t.sourceId && (t.state === "added" || t.state === "exists") && (
                        <button type="button" className="kx-tray-btn" onClick={() => open({ workspaceId: t.workspaceId ?? state?.workspaceId ?? "", sourceId: t.sourceId!, title: t.title ?? t.value })}>
                          Show
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </>
    );
  } else if (q) {
    body = (
      <>
        <h6>In your libraries</h6>
        {searching && !results.length ? (
          <p className="kx-tray-empty">
            <Waiting kind="search" size={14} label="Searching" /> Searching every library…
          </p>
        ) : q.length < 2 ? (
          <p className="kx-tray-empty">Type one more letter to search.</p>
        ) : results.length ? (
          results.map((s, i) => sourceRow(s, i, (state?.workspaces.length ?? 0) > 1))
        ) : (
          <p className="kx-tray-empty">No source title or author matches “{q}”.</p>
        )}
        {!!results.length && (
          <p className="kx-tray-hint">
            <kbd>↩</kbd> Copy citation <kbd>⌘↩</kbd> Open in Key
          </p>
        )}
        {noteRow && (
          <button type="button" className={`kx-tray-row${selected === sources.length ? " is-selected" : ""}`} onMouseEnter={() => setSelected(sources.length)} onClick={saveNote}>
            <Icon name="quickCapture" />
            <span className="kx-tray-text">
              <b>Save “{q}” as a note</b>
              <small>In {workspaceName}. The first line is the note's title.</small>
            </span>
          </button>
        )}
      </>
    );
  } else {
    const work = state?.work ?? [];
    const needs = state?.needs ?? [];
    body = (
      <>
        {!!(work.length || needs.length) && <h6>Now</h6>}
        {needs.map((n) => (
          <div key={n.id} className="kx-tray-row is-warn">
            <Icon name={n.icon} />
            <span className="kx-tray-text">
              <b>{n.title}</b>
              <small>{n.detail}</small>
            </span>
            {n.action && (
              <button type="button" className="kx-tray-btn" onClick={() => (n.action!.op === "settings" ? void call("settings") : n.action!.source && open(n.action!.source))}>
                {n.action.label}
              </button>
            )}
          </div>
        ))}
        {work.map((w) => (
          <div key={w.id} className="kx-tray-row">
            <Waiting kind={w.wait} label={w.detail} />
            <span className="kx-tray-text">
              <b>{w.name}</b>
              <small>{w.detail}</small>
            </span>
          </div>
        ))}
        {!!state?.recent.length && <h6>Added recently to {workspaceName}</h6>}
        {state?.recent.map((s, i) => sourceRow(s, i, false))}
        {!!state?.connected.length && <h6>Connected</h6>}
        {!!state?.connected.length && (
          <div className="kx-tray-conn">
            {state.connected.map((c) => (
              <span key={c.id} title={`${c.name}: ${c.detail}`}>
                <Icon name={c.icon} size={18} />
                <i className={c.ok ? "is-ok" : ""} />
                <em>{c.name}</em>
              </span>
            ))}
          </div>
        )}
        {state && !work.length && !needs.length && !state.recent.length && !state.connected.length && <p className="kx-tray-empty">Nothing runs in the background now.</p>}
      </>
    );
  }

  return (
    <main className="kx-tray" ref={root} onKeyDown={onKey}>
      <label className="kx-tray-field kx-add-ids-field" data-flagged={(flagged && !!q) || undefined}>
        <Icon name={adding ? "addToLibrary" : "search"} />
        {tokens.map((t) => {
          const kind = KIND[t.kind];
          const st = t.state === "ready" ? undefined : STATUS[t.state];
          return (
            <span key={t.id} className="kx-token kx-add-token" data-kind={t.kind} data-state={t.state} data-tone={st?.tone} title={[`${kind.label} ${t.value}`, st?.label, t.title].filter(Boolean).join(" · ")}>
              {busyState(t) ? <Waiting kind="details" size={10} className="kx-add-spinner" /> : <Icon name={st?.icon ?? kind.icon} size={11} />}
              <span className="kx-token-scope">{kind.label}</span>
              <span className="kx-token-value">{t.kind === "url" ? t.value.replace(/^https?:\/\/(www\.)?/i, "") : t.value}</span>
              <button type="button" aria-label={`Remove ${kind.label} ${t.value}`} disabled={busyState(t)} onClick={() => (setTokens(tokens.filter((o) => o !== t)), field.current?.focus())}>
                <Icon name="close" size={8} />
              </button>
            </span>
          );
        })}
        <input
          ref={field}
          autoFocus
          value={query}
          placeholder={adding ? "Add another" : "Search, or paste a DOI or link"}
          aria-label="Search, or paste a DOI or link"
          onChange={(e) => {
            const value = e.target.value;
            setQuery(value);
            setFlagged(false);
            if (/[,;\n]\s*$/.test(value)) void read(value);
            else if ((adding || identifierKind(value.trim())) && /\S\s$/.test(value)) void read(value, true);
          }}
          onPaste={(e) => {
            const text = e.clipboardData.getData("text");
            if (!text.trim()) return;
            const el = e.currentTarget;
            const joined = `${query.slice(0, el.selectionStart ?? query.length)}${text}${query.slice(el.selectionEnd ?? query.length)}`;
            // Only identifiers become tokens; other pasted text stays a search.
            if (!adding && !identifierKind(text.trim()) && !/^(PMID|PMC|arXiv|ISBN|10\.)/i.test(text.trim()) && !/[\n,;]/.test(text.trim())) return;
            e.preventDefault();
            setQuery(joined);
            void read(joined);
          }}
          onKeyDown={(e) => {
            if (e.key === "Backspace" && !query && tokens.length && e.currentTarget.selectionStart === 0) {
              const last = tokens[tokens.length - 1];
              if (!busyState(last)) (e.preventDefault(), setTokens(tokens.slice(0, -1)));
            }
          }}
        />
        <kbd>⌃⌥Space</kbd>
      </label>
      <div className="kx-tray-body">{body}</div>
      {notice && (
        <p className={`kx-tray-notice${notice.error ? " is-error" : ""}`} role="status">
          {notice.mark && <ActionMark kind={notice.mark} />}
          <span>{notice.text}</span>
        </p>
      )}
      <footer className="kx-tray-foot">
        <label className="kx-tray-ws" title="Where adds and notes go">
          <Icon name="workspace" size={14} />
          <select value={state?.workspaceId ?? ""} aria-label="Workspace for adds and notes" onChange={(e) => chooseWorkspace(e.target.value)}>
            {state?.workspaces.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
          <Icon name="chevronUpDown" size={12} />
        </label>
        <span className="kx-tray-sp" />
        <button type="button" className="kx-tray-btn is-quiet" onClick={() => void call("openKey")}>
          Open Key
        </button>
        <span className="kx-tray-more">
          <button type="button" className="kx-tray-btn is-icon" aria-label="More" aria-expanded={more} onClick={() => setMore((m) => !m)}>
            <Icon name="more" />
          </button>
          {more && (
            <span className="kx-tray-menu" role="menu">
              <button type="button" role="menuitem" onClick={() => void call("settings")}>
                Settings…
              </button>
              <hr />
              <button type="button" role="menuitem" onClick={() => void call("quit")}>
                Quit Key
              </button>
            </span>
          )}
        </span>
      </footer>
    </main>
  );
}
