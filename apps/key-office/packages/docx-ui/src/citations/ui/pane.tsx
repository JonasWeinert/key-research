// The Citations pane: “In text” lists every citation in document order (its text, the words
// around it, its page; other managers' flagged) — click to jump and edit; “Sources” lists every
// work cited with its count and check flags — click to light up its citations and step through
// them, with Cite again, Open source, Replace with… and Remove from all. The footer holds the
// document-wide actions: style, Refresh, Bibliography, Convert, Check references.
import { useEffect, useMemo, useState } from "react";
import type { EditorController } from "../../state/editor";
import { IconButton, PaneTabs, SearchBox } from "../../panes/kit";
import { CONVERT_DIALOG } from "./panels";
import { managerOf, type AnyCitation, type CitationController } from "../controller";
import { describeCsl } from "./bubble";
import { flagsOf } from "./overlays";
import { useCiteState, useCiteUi, useController } from "./hooks";
import { Icon } from "./icons";

export function CitationsPane({ editor }: { editor: EditorController; close: () => void }) {
  const c = useController(editor);
  const state = useCiteState(c);
  const ui = useCiteUi(c);
  const [filter, setFilter] = useState("");
  // Leaving the pane clears what it lit up.
  useEffect(() => () => c?.clearSource(), [c]);
  if (!c || !state || !ui) return <div className="kd-check-clean">Citations need Key’s library.</div>;
  const all = c.all();
  const flags = flagsOf(state);
  return (
    <div className="kd-cpane">
      <PaneTabs
        value={ui.paneTab}
        tabs={[
          ["text", `In text${all.length ? ` · ${all.length}` : ""}`],
          ["sources", `Sources${state.citations.length ? ` · ${c.cited().length}` : ""}`],
        ]}
        onChange={(paneTab) => {
          if (paneTab === "text") c.clearSource();
          c.setUi({ paneTab });
        }}
      />
      {(all.length > 6 || filter) && <SearchBox value={filter} onChange={setFilter} placeholder={ui.paneTab === "text" ? "Filter citations" : "Filter sources"} />}
      {state.failed && (
        <div className="kd-check-issue" data-severity="error">
          <span className="kd-check-icon">
            <Icon name="warning" size={13} />
          </span>
          <span className="kd-check-message">Citations couldn’t be formatted: {state.failed}</span>
        </div>
      )}
      {ui.paneTab === "text" ? <InText c={c} all={all} filter={filter} flags={flags} /> : <Sources c={c} filter={filter} flags={flags} />}
      <Footer c={c} editor={editor} />
    </div>
  );
}

const pageOf = (a: AnyCitation) => {
  const p = a.c.where?.page;
  return p === undefined ? "" : `p. ${p + 1}`;
};
const trimStart = (s: string | undefined) => (s && s.length >= 58 ? `…${s.slice(-46).replace(/^\S*\s/, "")}` : (s ?? ""));
const trimEnd = (s: string | undefined) => (s && s.length >= 58 ? `${s.slice(0, 46).replace(/\s\S*$/, "")}…` : (s ?? ""));

function InText({ c, all, filter, flags }: { c: CitationController; all: AnyCitation[]; filter: string; flags: Map<string, string> }) {
  const q = filter.trim().toLowerCase();
  const focus = c.ui.bubble?.citationId;
  const shown = q ? all.filter((a) => `${a.c.text} ${a.c.before ?? ""} ${a.c.after ?? ""}`.toLowerCase().includes(q)) : all;
  if (!all.length)
    return (
      <div className="kd-cpane-empty">
        <Icon name="quote" size={22} />
        <p>No citations yet.</p>
        <p className="kd-cpane-hint">Type @ in the text or press ⌃⌘C to cite a source.</p>
      </div>
    );
  return (
    <ul className="kd-cpane-list" aria-label="Citations in document order">
      {shown.map((a) => {
        const flagged = !a.foreign && a.c.items.some((i) => flags.has(i.id));
        return (
          <li key={a.c.id}>
            <button type="button" className="kd-cpane-cite" aria-current={focus === a.c.id || undefined} data-foreign={a.foreign || undefined} onClick={() => void c.showCitation(a.c.id)}>
              <span className="kd-cpane-cite-head">
                <span className="kd-cpane-cite-text">{a.c.text || "(…)"}</span>
                {flagged && (
                  <span className="kd-cite-flag" title={a.foreign ? undefined : a.c.items.map((i) => flags.get(i.id)).filter(Boolean).join("\n")}>
                    <Icon name="warning" size={11} />
                  </span>
                )}
                {a.foreign && <span className="kd-cpane-badge">{managerOf(a.c)}</span>}
                <span className="kd-cpane-page">
                  {a.c.noteIndex > 0 ? `note ${a.c.noteIndex} · ` : ""}
                  {pageOf(a)}
                </span>
              </span>
              {(a.c.before || a.c.after) && (
                <span className="kd-cpane-snippet">
                  {trimStart(a.c.before)}
                  <mark>{a.c.text}</mark>
                  {trimEnd(a.c.after)}
                </span>
              )}
            </button>
          </li>
        );
      })}
      {q && !shown.length && <li className="kd-cpane-hint">No citations match.</li>}
    </ul>
  );
}

function Sources({ c, filter, flags }: { c: CitationController; filter: string; flags: Map<string, string> }) {
  const state = c.session.state;
  const cited = useMemo(() => c.cited(), [state.citations]);
  const [menu, setMenu] = useState<string | null>(null);
  const q = filter.trim().toLowerCase();
  useEffect(() => void c.describe(cited.map((w) => w.id)), [cited]);
  const foreignWorks = useMemo(() => {
    const out: string[] = [];
    for (const f of state.foreign) for (const e of f.embedded ?? []) {
      const d = describeCsl(e);
      if (d && !out.includes(d)) out.push(d);
    }
    return out;
  }, [state.foreign]);
  if (!cited.length && !foreignWorks.length)
    return (
      <div className="kd-cpane-empty">
        <Icon name="book" size={22} />
        <p>No sources cited yet.</p>
      </div>
    );
  const rows = cited.filter(({ id }) => {
    if (!q) return true;
    const w = c.works.get(id);
    return `${w?.title ?? id} ${w?.authors ?? ""} ${w?.year ?? ""}`.toLowerCase().includes(q);
  });
  const current = c.ui.source;
  return (
    <>
      <ul className="kd-cpane-list" aria-label="Sources cited">
        {rows.map(({ id, count }) => {
          const w = c.works.get(id);
          const flag = flags.get(id) ?? (w?.flag === "retracted" ? "Retracted" : undefined);
          const note = w?.flag === "preprint" ? "Preprint" : w?.flag === "incomplete" ? "Missing details" : undefined;
          const active = current?.id === id;
          return (
            <li key={id} className="kd-cpane-source" data-active={active || undefined}>
              <button type="button" className="kd-cpane-source-main" onClick={() => c.focusSource(id)} title={count > 1 ? "Click again for the next citation" : undefined}>
                <span className="kd-cpane-source-title">{w?.title ?? id}</span>
                <span className="kd-cpane-source-meta">
                  {[w?.authors, w?.year, w?.container].filter(Boolean).join(" · ")}
                </span>
                {(flag || note) && (
                  <span className={`kd-cpane-source-flag${flag ? " is-problem" : ""}`}>
                    <Icon name={flag ? "warning" : "info"} size={11} /> {flag ?? note}
                  </span>
                )}
              </button>
              <span className="kd-cpane-source-side">
                <span className="kd-cpane-count" title={`Cited ${count} time${count === 1 ? "" : "s"}`}>
                  {active ? `${current.index + 1}/${count}` : `×${count}`}
                </span>
                {active && count > 1 && (
                  <span className="kd-cpane-steps">
                    <IconButton label="Previous citation" onClick={() => c.focusSource(id, -1)}>
                      <Icon name="chevronUp" size={11} />
                    </IconButton>
                    <IconButton label="Next citation" onClick={() => c.focusSource(id, 1)}>
                      <Icon name="chevronDown" size={11} />
                    </IconButton>
                  </span>
                )}
                <IconButton label="Actions" aria-expanded={menu === id} onClick={() => setMenu(menu === id ? null : id)}>
                  <Icon name="more" size={13} />
                </IconButton>
              </span>
              {menu === id && (
                <div className="kd-cpane-actions" role="menu">
                  <button type="button" role="menuitem" onClick={() => (setMenu(null), void c.citeAgain(id))}>
                    <Icon name="quote" size={12} /> Cite again at the caret
                  </button>
                  <button type="button" role="menuitem" onClick={() => (setMenu(null), c.openSource({ id }))}>
                    <Icon name="external" size={12} /> Open source
                  </button>
                  <button type="button" role="menuitem" onClick={(e) => (setMenu(null), void c.replaceWork(id, (e.currentTarget as HTMLElement).getBoundingClientRect()))}>
                    <Icon name="sync" size={12} /> Replace with…
                  </button>
                  <button type="button" role="menuitem" className="is-danger" onClick={() => (setMenu(null), void c.removeWork(id))}>
                    <Icon name="close" size={12} /> Remove from all {count > 1 ? `${count} citations` : "citations"}
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {foreignWorks.length > 0 && (
        <div className="kd-cpane-foreign">
          <div className="kd-cpane-subhead">In other managers’ citations</div>
          <ul>
            {foreignWorks.slice(0, 30).map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function Footer({ c, editor }: { c: CitationController; editor: EditorController }) {
  const state = c.session.state;
  const problems = (state.issues ?? []).filter((i) => i.severity !== "info").length;
  return (
    <div className="kd-cpane-foot">
      <label className="kd-cite-style">
        <span>Style</span>
        <select aria-label="Citation style" value={state.style} onChange={(e) => void c.session.setStyle(e.target.value)}>
          <option value="">Default style</option>
          {state.style && !state.styles.some((s) => s.id === state.style) && <option value={state.style}>{state.style}</option>}
          {state.styles.map((s) => (
            <option key={s.id} value={s.id}>
              {s.title}
            </option>
          ))}
        </select>
      </label>
      <div className="kd-cpane-foot-row">
        <button type="button" onClick={() => void c.session.insertBibliography()} title="Insert the bibliography at the caret, or update it">
          <Icon name="list" size={12} /> Bibliography
        </button>
        <button type="button" disabled={state.rendering} onClick={() => void c.session.refresh(true)} title="Format every citation and the bibliography again">
          <Icon name="sync" size={12} /> {state.rendering ? "Refreshing…" : "Refresh"}
        </button>
      </div>
      <div className="kd-cpane-foot-row">
        <button
          type="button"
          disabled={!c.provider.check || state.checking}
          onClick={() => {
            c.setUi({ paneTab: "sources" });
            void c.session.check();
          }}
          title="Look for retracted works, missing details and preprints with a published version"
        >
          <Icon name="warning" size={12} /> {state.checking ? "Checking…" : problems ? `Check references (${problems})` : "Check references"}
        </button>
        {state.foreign.length > 0 && (
          <button type="button" onClick={() => editor.openDialog(CONVERT_DIALOG)} title="Convert other managers' citations to Key citations">
            <Icon name="book" size={12} /> Convert {state.foreign.length}
          </button>
        )}
      </div>
    </div>
  );
}
