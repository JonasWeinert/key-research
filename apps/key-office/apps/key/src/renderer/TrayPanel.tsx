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

export default function TrayPanel() {
  const [state, setState] = useState<PanelState>();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PanelSource[]>([]);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const [added, setAdded] = useState<AddOutcome & { workspaceId: string }>();
  const [more, setMore] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLElement>(null);

  const load = useCallback(() => void call<PanelState>("state").then(setState, () => {}), []);
  useEffect(() => {
    load();
    // Each time the panel comes up: a fresh field and fresh state.
    return bridge().on("tray-panel-shown", () => {
      setQuery("");
      setResults([]);
      setNotice(undefined);
      setAdded(undefined);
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
  const identifier = identifierKind(q);
  // Search from two characters, once typing pauses.
  useEffect(() => {
    setSelected(0);
    setAdded(undefined);
    if (identifier || q.length < 2) {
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
  }, [q, identifier]);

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
  const add = () => {
    if (busy || !state?.workspaceId) return;
    setBusy(true);
    setNotice(undefined);
    const workspaceId = state.workspaceId;
    void call<AddOutcome>("add", { workspaceId, text: q })
      .then((outcome) => setAdded({ ...outcome, workspaceId }), (e) => setAdded({ status: "failed", message: message(e), workspaceId }))
      .finally(() => setBusy(false));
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
  const sources = q ? results : (state?.recent ?? []);
  const noteRow = !!q && !identifier && !searching;
  const rowCount = sources.length + (noteRow ? 1 : 0);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      if (more) setMore(false);
      else if (query) setQuery("");
      else void call("hide");
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (rowCount) setSelected((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + rowCount) % rowCount);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (identifier) return add();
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
  if (identifier) {
    body = (
      <>
        <h6>Add to your library</h6>
        <div className="kx-tray-add">
          <Icon name={identifier === "url" ? "globe" : identifier === "isbn" ? "isbn" : "doi"} />
          <span className="kx-tray-text">
            <b>{q}</b>
            <small>
              {identifier === "url"
                ? "Key looks for the work behind this link. Without one, it keeps the page as a web source."
                : "Key looks up the work and adds it. No window opens."}
            </small>
          </span>
        </div>
        {added ? (
          <p className={`kx-tray-result${added.status === "added" || added.status === "exists" ? "" : " is-error"}`} role="status">
            {added.status === "added" && <ActionMark kind="collected" />}
            <span>
              {added.status === "added"
                ? `Added to ${workspaceName}${added.title ? `: ${added.title}` : ""}.`
                : added.status === "exists"
                  ? `Already in ${workspaceName}${added.title ? `: ${added.title}` : ""}.`
                  : added.message || "Key could not add this."}
            </span>
            {added.sourceId && (added.status === "added" || added.status === "exists") && (
              <button type="button" className="kx-tray-btn" onClick={() => open({ workspaceId: added.workspaceId, sourceId: added.sourceId!, title: added.title ?? q })}>
                Open
              </button>
            )}
          </p>
        ) : (
          <div className="kx-tray-addbar">
            <span>To {workspaceName || "your library"}. Pick another workspace below.</span>
            <button type="button" className="kx-tray-btn is-primary" disabled={busy || !state?.workspaceId} onClick={add}>
              {busy ? <Waiting kind="details" size={14} label="Adding" /> : null}
              Add <kbd>↩</kbd>
            </button>
          </div>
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
      <label className="kx-tray-field">
        <Icon name="search" />
        <input ref={field} autoFocus value={query} placeholder="Search, or paste a DOI or link" aria-label="Search, or paste a DOI or link" onChange={(e) => setQuery(e.target.value)} />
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
