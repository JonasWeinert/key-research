// The Citations pane, Word's citations list in Key's look: where each citation comes from (Key,
// Zotero, Mendeley, EndNote, Citavi, Word, another manager) and whether its works are in the
// user's library. “In text” lists every citation in document order — click to jump to it;
// “Sources” lists every work once, across managers, with its count and library status (a likely
// match shows the library work to Confirm or reject). Citations and works can be added to the
// library or Inbox, and other managers' citations converted, one at a time or selected in bulk.
// The footer holds the document-wide actions: style, Bibliography, Refresh, Check references.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { EditorController } from "../../state/editor";
import { IconButton, PaneTabs, SearchBox } from "../../panes/kit";
import { type AnyCitation, type CitationController } from "../controller";
import type { CiteStatus, DocWork } from "../library";
import { isDocId, ORIGINS, originName, type CitationFormat, type Origin } from "../model";
import { flagsOf, switchToKeyFormat } from "./overlays";
import { useCiteState, useCiteUi, useController } from "./hooks";
import { InlineIcon as Icon } from "../../icons";
import { LibBadge, OriginBadge } from "./status";
import { insertHint } from "../hint";

type ConvertMode = "keep" | "library" | "inbox";

export function CitationsPane({ editor }: { editor: EditorController; close: () => void }) {
  const c = useController(editor);
  const state = useCiteState(c);
  const ui = useCiteUi(c);
  const [filter, setFilter] = useState("");
  const [origins, setOrigins] = useState<Origin[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  // Leaving the pane clears what it lit up.
  useEffect(() => () => c?.clearSource(), [c]);
  useEffect(() => setPicked(new Set()), [ui?.paneTab]);
  if (!c || !state || !ui) return <div className="kd-check-clean">Citations need Key’s library.</div>;
  const all = c.all();
  const flags = flagsOf(state);
  const counts = new Map<Origin, number>();
  for (const a of all) counts.set(originOf(a), (counts.get(originOf(a)) ?? 0) + 1);
  const present = ORIGINS.filter((o) => counts.has(o));
  const otherNames = [...new Set(all.filter((a) => a.foreign && a.c.kind === "other").map((a) => originName(a.c as { kind: Origin; manager?: string })))];
  const works = c.library.works();
  const linkable = c.library.linkable();
  const toggleOrigin = (o: Origin) => setOrigins((list) => (list.includes(o) ? list.filter((x) => x !== o) : [...list, o]));
  return (
    <div className="kd-cpane">
      {present.length > 0 && (
        <div className="kd-cpane-origins" role="group" aria-label="Show citations from">
          {present.map((o) => (
            <button key={o} type="button" className="kd-cpane-chip" data-origin={o} aria-pressed={origins.includes(o)} onClick={() => toggleOrigin(o)} title={o === "other" && otherNames.length ? otherNames.join(", ") : undefined}>
              {o === "other" && otherNames.length === 1 ? otherNames[0] : ORIGIN_LABEL[o]} <span className="kd-cpane-chip-n">{counts.get(o)}</span>
            </button>
          ))}
        </div>
      )}
      {present.length > 1 && (
        <p className="kd-cpane-note">
          <Icon name="info" size={12} /> Mixed document: citations from {listOf(present.map((o) => (o === "other" ? (otherNames.join(", ") || "another manager") : ORIGIN_LABEL[o])))}. They are formatted separately until converted to Key citations.
        </p>
      )}
      {linkable.citations > 0 && (
        <div className="kd-cpane-notice">
          <span>
            {linkable.works === 1 ? "1 work" : `${linkable.works} works`} kept in this document {linkable.works === 1 ? "is" : "are"} in your library now.
          </span>
          <button type="button" onClick={() => void c.library.linkToLibrary()} title="Cite the library works instead of the copies kept in the document">
            Link {linkable.citations === 1 ? "citation" : `${linkable.citations} citations`}
          </button>
        </div>
      )}
      <PaneTabs
        value={ui.paneTab}
        tabs={[
          ["text", `In text${all.length ? ` · ${all.length}` : ""}`],
          ["sources", `Sources${works.length ? ` · ${works.length}` : ""}`],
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
      {ui.paneTab === "text" ? (
        <InText c={c} all={all} filter={filter} origins={origins} flags={flags} picked={picked} setPicked={setPicked} />
      ) : (
        <Sources c={c} works={works} filter={filter} origins={origins} flags={flags} picked={picked} setPicked={setPicked} />
      )}
      <Footer c={c} />
    </div>
  );
}

const ORIGIN_LABEL: Record<Origin, string> = { key: "Key", zotero: "Zotero", mendeley: "Mendeley", endnote: "EndNote", citavi: "Citavi", word: "Word", other: "Other" };
const originOf = (a: AnyCitation): Origin => (a.foreign ? a.c.kind : "key");
const listOf = (names: string[]) => (names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
const pageOf = (a: AnyCitation) => {
  const p = a.c.where?.page;
  return p === undefined ? "" : `p. ${p + 1}`;
};
const trimStart = (s: string | undefined) => (s && s.length >= 58 ? `…${s.slice(-46).replace(/^\S*\s/, "")}` : (s ?? ""));
const trimEnd = (s: string | undefined) => (s && s.length >= 58 ? `${s.slice(0, 46).replace(/\s\S*$/, "")}…` : (s ?? ""));
const notIn = (st: CiteStatus) => st === "none" || st === "partly" || st === "likely";

/** A work's label: the CSL-JSON the document carries, else the library's description. */
function workTitle(c: CitationController, w: DocWork): { title: string; meta: string } {
  const lib = w.libraryId ? c.works.get(w.libraryId) : undefined;
  const title = w.title || lib?.title || (w.libraryId ?? "A work without details");
  const meta = [w.authors || lib?.authors, w.year ?? lib?.year, lib?.container ?? (w.csl as { "container-title"?: string } | undefined)?.["container-title"]].filter(Boolean).join(" · ");
  return { title, meta };
}

/** The works not in the library that `add` can send there. */
const addable = (ws: (DocWork | null)[]) => ws.filter((w): w is DocWork => !!w && !!w.csl && w.status !== "certain");

// ── selection and bulk actions ───────────────────────────────────────────
function Bulk({ count, total, onAll, quick, onClear, actions }: { count: number; total: number; onAll(): void; quick: { label: string; title?: string; run(): void; n: number }[]; onClear(): void; actions: ReactNode }) {
  if (!count)
    return (
      <div className="kd-cpane-bulk is-idle">
        <span>Select</span>
        <button type="button" onClick={onAll} disabled={!total}>
          All
        </button>
        {quick.map((q) => (
          <button key={q.label} type="button" onClick={q.run} disabled={!q.n} title={q.title}>
            {q.label} <span className="kd-cpane-chip-n">{q.n}</span>
          </button>
        ))}
      </div>
    );
  return (
    <div className="kd-cpane-bulk" role="toolbar" aria-label="Selected">
      <span className="kd-cpane-bulk-n">{count} selected</span>
      {actions}
      <span className="kd-cite-spacer" />
      <IconButton label="Clear the selection" onClick={onClear}>
        <Icon name="close" size={11} />
      </IconButton>
    </div>
  );
}

function ConvertMenu({ c, ids, disabled, label = "Convert" }: { c: CitationController; ids: string[]; disabled?: boolean; label?: string }) {
  const [open, setOpen] = useState(false);
  const run = (mode: ConvertMode) => {
    setOpen(false);
    void c.convertCitations(ids, mode);
  };
  return (
    <span className="kd-cpane-menuwrap">
      <button type="button" disabled={disabled || !ids.length} aria-expanded={open} onClick={() => setOpen(!open)} title="Make them Key citations">
        {label}
        {ids.length ? ` ${ids.length}` : ""} <Icon name="chevronDown" size={9} />
      </button>
      {open && (
        <div className="kd-cpane-actions is-floating" role="menu" onMouseLeave={() => setOpen(false)}>
          <ConvertItems c={c} run={run} />
        </div>
      )}
    </span>
  );
}
function ConvertItems({ c, run }: { c: CitationController; run(mode: ConvertMode): void }) {
  return (
    <>
      <button type="button" role="menuitem" onClick={() => run("keep")} title="Works in your library are cited from it; the others are kept in this document">
        <Icon name="convert" size={12} /> Convert without adding
      </button>
      <button type="button" role="menuitem" disabled={!c.provider.addWorks} onClick={() => run("library")} title="Works not in your library are added first (no duplicates)">
        <Icon name="plus" size={12} /> Convert and add to library
      </button>
      <button type="button" role="menuitem" disabled={!c.provider.addWorks} onClick={() => run("inbox")} title="Works not in your library go to your Inbox for review; they stay in this document until you accept them">
        <Icon name="plus" size={12} /> Convert and add to Inbox
      </button>
    </>
  );
}
function AddButtons({ c, works }: { c: CitationController; works: DocWork[] }) {
  const n = works.length;
  return (
    <>
      <button type="button" disabled={!n || !c.provider.addWorks} onClick={() => void c.addWorks(works, "library")} title={n ? `Add ${n === 1 ? "1 work" : `${n} works`} to your library (citations stay as they are)` : "Nothing selected is missing from your library"}>
        Add to library
      </button>
      <button type="button" disabled={!n || !c.provider.addWorks} onClick={() => void c.addWorks(works, "inbox")} title={n ? `Send ${n === 1 ? "1 work" : `${n} works`} to your Inbox for review` : "Nothing selected is missing from your library"}>
        Inbox
      </button>
    </>
  );
}

function Check({ on, onChange, label }: { on: boolean; onChange(on: boolean): void; label: string }) {
  return (
    <label className="kd-cpane-check" onClick={(e) => e.stopPropagation()}>
      <input type="checkbox" checked={on} aria-label={label} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}
const toggle = (set: Set<string>, id: string, on: boolean) => {
  const next = new Set(set);
  if (on) next.add(id);
  else next.delete(id);
  return next;
};

// ── In text ──────────────────────────────────────────────────────────────
function InText({ c, all, filter, origins, flags, picked, setPicked }: { c: CitationController; all: AnyCitation[]; filter: string; origins: Origin[]; flags: Map<string, string>; picked: Set<string>; setPicked(s: Set<string>): void }) {
  const [menu, setMenu] = useState<string | null>(null);
  const q = filter.trim().toLowerCase();
  const focus = c.ui.bubble?.citationId;
  const shown = all.filter((a) => (!origins.length || origins.includes(originOf(a))) && (!q || `${a.c.text} ${a.c.before ?? ""} ${a.c.after ?? ""}`.toLowerCase().includes(q)));
  if (!all.length)
    return (
      <div className="kd-cpane-empty">
        <Icon name="cite" size={22} />
        <p>No citations yet.</p>
        <p className="kd-cpane-hint">{insertHint(c.editor.registry)}</p>
      </div>
    );
  const status = (a: AnyCitation) => c.library.citationStatus(a.c.id);
  const sel = shown.filter((a) => picked.has(a.c.id));
  const selForeign = sel.filter((a) => a.foreign).map((a) => a.c.id);
  const selWorks = [...new Map(addable(sel.flatMap((a) => c.library.worksOf(a.c.id))).map((w) => [w.key, w])).values()];
  return (
    <>
      <Bulk
        count={sel.length}
        total={shown.length}
        onAll={() => setPicked(new Set(shown.map((a) => a.c.id)))}
        quick={[
          { label: "Not in library", n: shown.filter((a) => notIn(status(a).status)).length, run: () => setPicked(new Set(shown.filter((a) => notIn(status(a).status)).map((a) => a.c.id))) },
          { label: "Others", title: "Citations from Zotero, EndNote and other managers", n: shown.filter((a) => a.foreign).length, run: () => setPicked(new Set(shown.filter((a) => a.foreign).map((a) => a.c.id))) },
        ]}
        onClear={() => setPicked(new Set())}
        actions={
          <>
            <AddButtons c={c} works={selWorks} />
            <ConvertMenu c={c} ids={selForeign} />
          </>
        }
      />
      <ul className="kd-cpane-list" aria-label="Citations in document order">
        {shown.map((a) => {
          const flagged = !a.foreign && a.c.items.some((i) => flags.has(i.id));
          const st = status(a);
          const works = c.library.worksOf(a.c.id);
          const add = addable(works);
          const docOnly = !a.foreign && a.c.items.some((i) => isDocId(i.id));
          return (
            <li key={a.c.id} className="kd-cpane-item" data-picked={picked.has(a.c.id) || undefined}>
              <Check on={picked.has(a.c.id)} label={`Select ${a.c.text}`} onChange={(on) => setPicked(toggle(picked, a.c.id, on))} />
              <button type="button" className="kd-cpane-cite" aria-current={focus === a.c.id || undefined} data-foreign={a.foreign || undefined} onClick={() => void c.showCitation(a.c.id)}>
                <span className="kd-cpane-cite-head">
                  <span className="kd-cpane-cite-text">{a.c.text || "(…)"}</span>
                  {flagged && (
                    <span className="kd-cite-flag" title={a.foreign ? undefined : a.c.items.map((i) => flags.get(i.id)).filter(Boolean).join("\n")}>
                      <Icon name="warning" size={11} />
                    </span>
                  )}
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
                <span className="kd-cpane-badges">
                  <OriginBadge origins={[originOf(a)]} names={[a.foreign ? originName(a.c) : "Key"]} />
                  <LibBadge status={st.status} reason={st.reason} />
                  {docOnly && <span className="kd-cpane-docnote" title="Some of its works are kept only in this document">in document</span>}
                </span>
              </button>
              <IconButton label="Actions" aria-expanded={menu === a.c.id} onClick={() => setMenu(menu === a.c.id ? null : a.c.id)}>
                <Icon name="more" size={13} />
              </IconButton>
              {menu === a.c.id && (
                <div className="kd-cpane-actions" role="menu">
                  {a.foreign ? (
                    <ConvertItems c={c} run={(mode) => (setMenu(null), void c.convertCitations([a.c.id], mode))} />
                  ) : (
                    <button type="button" role="menuitem" onClick={() => (setMenu(null), void c.openBubble(a.c.id, { focus: true }))}>
                      <Icon name="cite" size={12} /> Edit citation…
                    </button>
                  )}
                  {add.length > 0 && (
                    <>
                      <button type="button" role="menuitem" disabled={!c.provider.addWorks} onClick={() => (setMenu(null), void c.addWorks(add, "library"))}>
                        <Icon name="plus" size={12} /> Add {add.length === 1 ? "its work" : `its ${add.length} works`} to library
                      </button>
                      <button type="button" role="menuitem" disabled={!c.provider.addWorks} onClick={() => (setMenu(null), void c.addWorks(add, "inbox"))}>
                        <Icon name="plus" size={12} /> Add {add.length === 1 ? "its work" : `its ${add.length} works`} to Inbox
                      </button>
                    </>
                  )}
                </div>
              )}
            </li>
          );
        })}
        {!shown.length && <li className="kd-cpane-hint">No citations match.</li>}
      </ul>
    </>
  );
}

// ── Sources ──────────────────────────────────────────────────────────────
function Sources({ c, works, filter, origins, flags, picked, setPicked }: { c: CitationController; works: DocWork[]; filter: string; origins: Origin[]; flags: Map<string, string>; picked: Set<string>; setPicked(s: Set<string>): void }) {
  const [menu, setMenu] = useState<string | null>(null);
  const libIds = useMemo(() => works.map((w) => w.libraryId).filter((x): x is string => !!x), [works]);
  useEffect(() => void c.describe(libIds), [libIds.join(",")]);
  const q = filter.trim().toLowerCase();
  if (!works.length)
    return (
      <div className="kd-cpane-empty">
        <Icon name="manageSources" size={22} />
        <p>No sources cited yet.</p>
      </div>
    );
  const shown = works.filter((w) => {
    if (origins.length && !w.origins.some((o) => origins.includes(o))) return false;
    if (!q) return true;
    const { title, meta } = workTitle(c, w);
    return `${title} ${meta}`.toLowerCase().includes(q);
  });
  const current = c.ui.source;
  const foreignOf = (ws: DocWork[]) => [...new Set(ws.flatMap((w) => w.refs.map((r) => r.citationId)).filter((id) => c.session.state.foreign.some((f) => f.id === id)))];
  const sel = shown.filter((w) => picked.has(w.key));
  const isKeyCited = (w: DocWork) => w.refs.some((r) => c.session.state.citations.some((k) => k.id === r.citationId));
  return (
    <>
      <Bulk
        count={sel.length}
        total={shown.length}
        onAll={() => setPicked(new Set(shown.map((w) => w.key)))}
        quick={[
          { label: "Not in library", n: shown.filter((w) => w.status === "none" || w.status === "likely").length, run: () => setPicked(new Set(shown.filter((w) => w.status === "none" || w.status === "likely").map((w) => w.key))) },
          { label: "Others", title: "Works cited through Zotero, EndNote and other managers", n: shown.filter((w) => w.origins.some((o) => o !== "key")).length, run: () => setPicked(new Set(shown.filter((w) => w.origins.some((o) => o !== "key")).map((w) => w.key))) },
        ]}
        onClear={() => setPicked(new Set())}
        actions={
          <>
            <AddButtons c={c} works={addable(sel)} />
            <ConvertMenu c={c} ids={foreignOf(sel)} label="Convert citations" />
          </>
        }
      />
      <ul className="kd-cpane-list" aria-label="Sources cited">
        {shown.map((w) => {
          const { title, meta } = workTitle(c, w);
          const flag = (w.libraryId && flags.get(w.libraryId)) || (w.libraryId && c.works.get(w.libraryId)?.flag === "retracted" ? "Retracted" : undefined);
          const active = current?.id === w.key;
          const foreign = foreignOf([w]);
          const citeId = w.libraryId && w.status === "certain" ? w.libraryId : w.docId;
          return (
            <li key={w.key} className="kd-cpane-source" data-active={active || undefined} data-picked={picked.has(w.key) || undefined}>
              <Check on={picked.has(w.key)} label={`Select ${title}`} onChange={(on) => setPicked(toggle(picked, w.key, on))} />
              <button type="button" className="kd-cpane-source-main" onClick={() => c.focusWork(w)} title={w.count > 1 ? "Click again for the next citation" : undefined}>
                <span className="kd-cpane-source-title">{title}</span>
                {meta && <span className="kd-cpane-source-meta">{meta}</span>}
                <span className="kd-cpane-badges">
                  <OriginBadge origins={w.origins} names={w.originNames} />
                  <LibBadge work status={w.status} reason={w.reason} />
                  {w.docId && w.status !== "certain" && <span className="kd-cpane-docnote" title="Its details are kept in this document">in document</span>}
                </span>
                {flag && (
                  <span className="kd-cpane-source-flag is-problem">
                    <Icon name="warning" size={11} /> {flag}
                  </span>
                )}
              </button>
              <span className="kd-cpane-source-side">
                <span className="kd-cpane-count" title={`Cited ${w.count} time${w.count === 1 ? "" : "s"}`}>
                  {active ? `${current.index + 1}/${w.refs.length}` : `×${w.count}`}
                </span>
                {active && w.refs.length > 1 && (
                  <span className="kd-cpane-steps">
                    <IconButton label="Previous citation" onClick={() => c.focusWork(w, -1)}>
                      <Icon name="chevronUp" size={11} />
                    </IconButton>
                    <IconButton label="Next citation" onClick={() => c.focusWork(w, 1)}>
                      <Icon name="chevronDown" size={11} />
                    </IconButton>
                  </span>
                )}
                <IconButton label="Actions" aria-expanded={menu === w.key} onClick={() => setMenu(menu === w.key ? null : w.key)}>
                  <Icon name="more" size={13} />
                </IconButton>
              </span>
              {w.status === "likely" && w.candidate && (
                <div className="kd-cpane-likely">
                  <span className="kd-cpane-likely-label" title={w.reason}>
                    Likely in your library as <b>{w.candidate.label}</b>
                  </span>
                  <span className="kd-cpane-likely-actions">
                    <button type="button" onClick={() => void c.library.decide(w, true)} title="It is the same work: cite the library work when converting">
                      Confirm
                    </button>
                    <button type="button" onClick={() => void c.library.decide(w, false)} title="A different work: it can be added on its own">
                      Not the same
                    </button>
                  </span>
                </div>
              )}
              {menu === w.key && (
                <div className="kd-cpane-actions" role="menu">
                  {!!w.csl && w.status !== "certain" && (
                    <>
                      <button type="button" role="menuitem" disabled={!c.provider.addWorks} onClick={() => (setMenu(null), void c.addWorks([w], "library"))}>
                        <Icon name="plus" size={12} /> Add to library
                      </button>
                      <button type="button" role="menuitem" disabled={!c.provider.addWorks} onClick={() => (setMenu(null), void c.addWorks([w], "inbox"))}>
                        <Icon name="plus" size={12} /> Add to Inbox
                      </button>
                    </>
                  )}
                  {foreign.length > 0 && <ConvertItems c={c} run={(mode) => (setMenu(null), void c.convertCitations(foreign, mode))} />}
                  {w.identity && c.session.state.links[w.identity] && (
                    <button type="button" role="menuitem" onClick={() => (setMenu(null), void c.library.undecide(w))}>
                      <Icon name="undo" size={12} /> Forget my answer about its library match
                    </button>
                  )}
                  {citeId && (
                    <button type="button" role="menuitem" onClick={() => (setMenu(null), void c.citeAgain(citeId))}>
                      <Icon name="cite" size={12} /> Cite again at the caret
                    </button>
                  )}
                  {w.libraryId && w.status === "certain" && (
                    <button type="button" role="menuitem" onClick={() => (setMenu(null), c.openSource({ id: w.libraryId! }))}>
                      <Icon name="external" size={12} /> Open source
                    </button>
                  )}
                  {isKeyCited(w) && citeId && (
                    <>
                      <button type="button" role="menuitem" onClick={(e) => (setMenu(null), void c.replaceWork(keyIdOf(c, w), (e.currentTarget as HTMLElement).getBoundingClientRect()))}>
                        <Icon name="swap" size={12} /> Replace with…
                      </button>
                      <button type="button" role="menuitem" className="is-danger" onClick={() => (setMenu(null), void c.removeWork(keyIdOf(c, w)))}>
                        <Icon name="remove" size={12} /> Remove from Key citations
                      </button>
                    </>
                  )}
                </div>
              )}
            </li>
          );
        })}
        {!shown.length && <li className="kd-cpane-hint">No sources match.</li>}
      </ul>
    </>
  );
}

/** The id Key citations cite a work by (library or document-only). */
function keyIdOf(c: CitationController, w: DocWork): string {
  for (const r of w.refs) {
    const k = c.session.state.citations.find((x) => x.id === r.citationId);
    if (k) return k.items[r.index]?.id ?? w.libraryId ?? w.docId ?? "";
  }
  return w.libraryId ?? w.docId ?? "";
}

const FORMATS: { id: CitationFormat; label: string; title: string }[] = [
  { id: "key", label: "Key", title: "One link per cited work, which Key reads and updates" },
  { id: "zotero", label: "Zotero", title: "Saved as Zotero's fields, so Zotero keeps working on them" },
  { id: "endnote", label: "EndNote", title: "Saved as EndNote's fields. Key has no EndNote record numbers: EndNote matches the works when it next formats the document" },
];

/** The document's citation format; changing it converts the citations already there on save. */
function FormatChoice({ c }: { c: CitationController }) {
  const now = c.session.format();
  const other = FORMATS.some((f) => f.id === now) ? undefined : c.session.state.roundTrip?.manager;
  const choose = async (format: CitationFormat) => {
    await c.session.setFormat(format);
    const name = FORMATS.find((f) => f.id === format)?.label ?? format;
    c.editor.host.notify?.(`This document's citations are saved in ${name}'s format from now on, the ones already there included.`, "info");
  };
  return (
    <label className="kd-cite-style" title={FORMATS.find((f) => f.id === now)?.title}>
      <span>Citation format</span>
      <select aria-label="Citation format" value={now} onChange={(e) => void choose(e.target.value as CitationFormat)}>
        {other && <option value={now}>{other}</option>}
        {FORMATS.map((f) => (
          <option key={f.id} value={f.id} title={f.title}>
            {f.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function Footer({ c }: { c: CitationController }) {
  const state = c.session.state;
  const problems = (state.issues ?? []).filter((i) => i.severity !== "info").length;
  const rt = state.roundTrip && state.roundTrip.support !== "weak" ? state.roundTrip : undefined;
  return (
    <div className="kd-cpane-foot">
      {rt && (
        <div className="kd-cpane-roundtrip" role="status">
          <span title={rt.notice}>
            {rt.manager} document — citations stay {rt.manager}-compatible
          </span>
          <button type="button" onClick={() => void switchToKeyFormat(c)} title={`Save this document's citations as Key citations from now on (${rt.manager} won't update them)`}>
            Switch to Key format
          </button>
        </div>
      )}
      {c.session.canSetFormat() && <FormatChoice c={c} />}
      <label className="kd-cite-style" title={rt ? `Saved as ${rt.manager}’s style too` : undefined}>
        <span>Style</span>
        <select aria-label="Citation style" value={state.style} onChange={(e) => void c.chooseStyle(e.target.value)}>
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
          <Icon name="bibliography" size={12} /> Bibliography
        </button>
        <button type="button" disabled={state.rendering} onClick={() => void c.session.refresh(true)} title="Format every citation and the bibliography again">
          <Icon name="sync" size={12} /> {state.rendering ? "Refreshing…" : "Refresh"}
        </button>
        <button
          type="button"
          disabled={!c.provider.check || state.checking}
          onClick={() => {
            c.setUi({ paneTab: "sources" });
            void c.session.check();
          }}
          title="Look for retracted works, missing details and preprints with a published version"
        >
          <Icon name="references" size={12} /> {state.checking ? "Checking…" : problems ? `Check (${problems})` : "Check"}
        </button>
      </div>
    </div>
  );
}

