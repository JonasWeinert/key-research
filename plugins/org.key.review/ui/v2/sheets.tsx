// The review's sheets: protocol, review settings (team, screening rules, keys), rename, delete,
// importing records (a literature run, a file, library sources), a record with its history,
// the arbiter's conflicts, a note, the PRISMA checklist and moving a review in from Covidence or
// Rayyan. The outputs sheet is in outputs.tsx.
import { useMemo, useState } from "react";
import { List, ListRow, SectionHeader } from "../../../../apps/key-office/packages/design-system/src";
import { shellUi } from "../../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { libraryAction } from "../../../../apps/key-office/apps/key/src/renderer/actions-library";
import type { LiteratureSearch } from "../../../../apps/key-office/apps/key/src/renderer/plugins/literature";
import type { RunSummary } from "../../../../apps/key-office/apps/key/src/renderer/db-search-api";
import { useSeam } from "../../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { Icon } from "../../../../apps/key-office/apps/key/src/renderer/icons";
import { DeleteReviewSheet, type ReviewContext } from "./ReviewTab";
import { Banner, Btn, Capsule, LoadError, Segmented, Sheet, useLoad } from "./kit";
import { DECISION_LABEL, errorText, formatDate, formatTime, plural, recordOf, settingsOf, type Criterion, type Decision, type HistoryEntry, type Person, type Phase, type Protocol, type Role } from "./model";
import { LiteratureOff, importText } from "./searches";
import { OutputsSheet } from "./outputs";

export type SheetRequest =
  | { kind: "protocol" }
  | { kind: "settings" }
  | { kind: "rename" }
  | { kind: "delete" }
  | { kind: "import"; tab?: "run" | "file" | "library" }
  | { kind: "outputs"; output?: Record<string, unknown> & { kind: string } }
  | { kind: "record"; rowId: string }
  | { kind: "conflicts"; rowId?: string; phase?: Phase }
  | { kind: "note"; rowId: string }
  | { kind: "checklist" }
  | { kind: "migrate" };

export function ReviewSheets(cx: ReviewContext & { sheet: SheetRequest; close: () => void }) {
  const { sheet, close } = cx;
  switch (sheet.kind) {
    case "protocol":
      return <ProtocolSheet cx={cx} onClose={close} />;
    case "settings":
      return <SettingsSheet cx={cx} onClose={close} />;
    case "rename":
      return <RenameSheet cx={cx} onClose={close} />;
    case "delete":
      return <DeleteReviewSheet spec={cx.spec} calls={cx.calls} viewId={cx.viewId} workspaceId={cx.workspaceId} onClose={close} />;
    case "import":
      return <ImportSheet cx={cx} tab={sheet.tab} onClose={close} />;
    case "outputs":
      return <OutputsSheet cx={cx} initial={sheet.output} onClose={close} />;
    case "record":
      return <RecordSheet cx={cx} rowId={sheet.rowId} onClose={close} />;
    case "conflicts":
      return <ConflictSheet cx={cx} rowId={sheet.rowId} phase={sheet.phase} onClose={close} />;
    case "note":
      return <NoteSheet cx={cx} rowId={sheet.rowId} onClose={close} />;
    case "checklist":
      return <ChecklistSheet cx={cx} onClose={close} />;
    case "migrate":
      return <MigrateSheet cx={cx} onClose={close} />;
  }
}

const PICO: [string, string, string][] = [
  ["population", "Population", "Who: patients, participants or settings"],
  ["intervention", "Intervention", "What is done or the exposure"],
  ["comparator", "Comparator", "Against what: placebo, usual care, none"],
  ["outcomes", "Outcomes", "What is measured"],
  ["designs", "Study designs", "Randomised trials, cohort studies …"],
];
const newId = (prefix: string) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

function ProtocolSheet({ cx, onClose }: { cx: ReviewContext; onClose: () => void }) {
  const [p, setP] = useState<Protocol>(() => structuredClone(cx.spec.protocol));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const setCriterion = (i: number, c: Partial<Criterion>) => setP((x) => ({ ...x, eligibility: x.eligibility.map((e, j) => (j === i ? { ...e, ...c } : e)) }));
  const save = () => {
    setBusy(true);
    cx.calls
      .update(cx.spec.id, { protocol: { ...p, eligibility: p.eligibility.filter((c) => c.label.trim()) } })
      .then(() => (cx.reload(), onClose()))
      .catch((e) => (setError(errorText(e)), setBusy(false)));
  };
  return (
    <Sheet
      title="Protocol"
      subtitle="The question, its parts and the eligibility criteria. Exclusion criteria are the reasons offered at full text."
      onClose={onClose}
      busy={busy}
      wide
      footer={
        <>
          <Btn onClick={onClose}>Cancel</Btn>
          <Btn primary disabled={busy} onClick={save}>
            Save protocol
          </Btn>
        </>
      }
    >
      <div className="kx-review-form">
        <label className="kx-review-field">
          <span>Review question</span>
          <textarea className="kx-review-textarea" rows={2} autoFocus value={p.question} placeholder="In adults with chronic low back pain, does exercise therapy reduce pain compared with usual care?" onChange={(e) => setP({ ...p, question: e.target.value })} />
        </label>
        <fieldset className="kx-review-grid-fields">
          <legend>PICO</legend>
          {PICO.map(([k, label, hint]) => (
            <label key={k} className="kx-review-field">
              <span>{label}</span>
              <input className="kx-review-input" placeholder={hint} value={p.pico[k] ?? ""} onChange={(e) => setP({ ...p, pico: { ...p.pico, [k]: e.target.value } })} />
            </label>
          ))}
        </fieldset>
        <SectionHeader
          title="Eligibility criteria"
          count={p.eligibility.length}
          actions={
            <>
              <Btn small quiet icon="plus" onClick={() => setP({ ...p, eligibility: [...p.eligibility, { id: newId("inc"), label: "", kind: "include" }] })}>
                Inclusion
              </Btn>
              <Btn small quiet icon="plus" onClick={() => setP({ ...p, eligibility: [...p.eligibility, { id: newId("exc"), label: "", kind: "exclude" }] })}>
                Exclusion
              </Btn>
            </>
          }
        />
        <ul className="kx-review-criteria">
          {p.eligibility.map((c, i) => (
            <li key={c.id}>
              <Capsule tone={c.kind === "include" ? "green" : "red"}>{c.kind === "include" ? "Include" : `Exclude ${p.eligibility.filter((x) => x.kind === "exclude").indexOf(c) + 1}`}</Capsule>
              <input className="kx-review-input" aria-label="Criterion" value={c.label} placeholder={c.kind === "include" ? "Randomised controlled trials" : "Not a randomised trial"} onChange={(e) => setCriterion(i, { label: e.target.value })} />
              <button type="button" className="kx-review-icon" aria-label="Remove criterion" title="Remove" onClick={() => setP({ ...p, eligibility: p.eligibility.filter((_, j) => j !== i) })}>
                <Icon name="minus" size={14} />
              </button>
            </li>
          ))}
        </ul>
        <div className="kx-review-grid-fields">
          <label className="kx-review-field">
            <span>Registration</span>
            <input className="kx-review-input" placeholder="PROSPERO CRD42…" value={p.registration} onChange={(e) => setP({ ...p, registration: e.target.value })} />
          </label>
          <label className="kx-review-field">
            <span>Review type</span>
            <select className="kx-review-select" value={p.kind} onChange={(e) => setP({ ...p, kind: e.target.value })}>
              <option value="systematic">Systematic review</option>
              <option value="scoping">Scoping review</option>
              <option value="rapid">Rapid review</option>
              <option value="umbrella">Umbrella review</option>
            </select>
          </label>
        </div>
        {error && <p className="kx-review-field-error">{error}</p>}
      </div>
    </Sheet>
  );
}

function SettingsSheet({ cx, onClose }: { cx: ReviewContext; onClose: () => void }) {
  const [team, setTeam] = useState<Person[]>(() => cx.spec.team.map((p) => ({ ...p })));
  const [p, setP] = useState<Protocol>(() => structuredClone(cx.spec.protocol));
  const s = settingsOf(p);
  const setS = (change: Partial<typeof s>) => setP({ ...p, settings: { ...s, ...change } });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const keysClash = new Set(Object.values(s.keys)).size < 3 || Object.values(s.keys).some((k) => !/^[a-z]$/.test(k) || "jkunhr".includes(k));
  const save = () => {
    setBusy(true);
    cx.calls
      .update(cx.spec.id, { team: team.filter((t) => t.name.trim()), protocol: p })
      .then(() => (cx.reload(), onClose()))
      .catch((e) => (setError(errorText(e)), setBusy(false)));
  };
  return (
    <Sheet
      title="Review settings"
      subtitle="Who works on this review and how records are screened."
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Btn onClick={onClose}>Cancel</Btn>
          <Btn primary disabled={busy || keysClash || !team.some((t) => t.role === "lead")} onClick={save}>
            Save
          </Btn>
        </>
      }
    >
      <div className="kx-review-form">
        <SectionHeader title="Team" count={team.length} actions={<Btn small quiet icon="plus" onClick={() => setTeam([...team, { id: newId("p"), name: "", role: "reviewer" }])}>Add person</Btn>} />
        <ul className="kx-review-criteria">
          {team.map((t, i) => (
            <li key={t.id}>
              <input className="kx-review-input" aria-label="Name" placeholder="Name" value={t.name} onChange={(e) => setTeam(team.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
              <select className="kx-review-select" aria-label="Role" value={t.role} onChange={(e) => setTeam(team.map((x, j) => (j === i ? { ...x, role: e.target.value as Role } : x)))}>
                <option value="lead">Lead</option>
                <option value="reviewer">Reviewer</option>
                <option value="arbiter">Arbiter</option>
              </select>
              <button type="button" className="kx-review-icon" aria-label="Remove person" title="Remove" disabled={team.length < 2} onClick={() => setTeam(team.filter((_, j) => j !== i))}>
                <Icon name="minus" size={14} />
              </button>
            </li>
          ))}
        </ul>
        <p className="kx-review-hint">The lead and arbiters resolve conflicts and see every reviewer’s decision. Reviewers see only their own while screening is blind.</p>
        <SectionHeader title="Screening" />
        <div className="kx-review-settings-group">
          <div className="kx-review-setting">
            <span>Reviewers per record, title and abstract</span>
            <Segmented label="Reviewers per record at title and abstract" size="small" value={String(p.reviewersPerRecord) as "1" | "2" | "3"} onChange={(v) => setP({ ...p, reviewersPerRecord: Number(v) })} options={[{ id: "1", label: "1" }, { id: "2", label: "2" }, { id: "3", label: "3" }]} />
          </div>
          <div className="kx-review-setting">
            <span>Reviewers per record, full text</span>
            <Segmented label="Reviewers per record at full text" size="small" value={String(s.reviewersFt) as "1" | "2" | "3"} onChange={(v) => setS({ reviewersFt: Number(v) })} options={[{ id: "1", label: "1" }, { id: "2", label: "2" }, { id: "3", label: "3" }]} />
          </div>
          <Toggle label="Blind screening" hint="Reviewers do not see each other’s decisions until a conflict is resolved." on={p.blind} set={(blind) => setP({ ...p, blind })} />
          <Toggle label="Any reviewer may resolve conflicts" hint="Otherwise only the lead and arbiters." on={s.anyReviewerResolves} set={(anyReviewerResolves) => setS({ anyReviewerResolves })} />
          <Toggle label="Maybe at title and abstract" on={s.maybe.tiab} set={(tiab) => setS({ maybe: { ...s.maybe, tiab } })} />
          <Toggle label="Maybe at full text" on={s.maybe.ft} set={(ft) => setS({ maybe: { ...s.maybe, ft } })} />
          <Toggle label="Move to the next record after deciding" on={s.autoAdvance} set={(autoAdvance) => setS({ autoAdvance })} />
        </div>
        <SectionHeader title="Decision keys" />
        <div className="kx-review-settings-group">
          {(["in", "out", "maybe"] as Decision[]).map((d) => (
            <div key={d} className="kx-review-setting">
              <span>{DECISION_LABEL[d]}</span>
              <input className="kx-review-input kx-review-key-input" aria-label={`Key for ${DECISION_LABEL[d]}`} maxLength={1} value={s.keys[d]} onChange={(e) => setS({ keys: { ...s.keys, [d]: e.target.value.toLowerCase() } })} />
            </div>
          ))}
        </div>
        {keysClash && <p className="kx-review-field-error">Each decision needs its own letter, other than J, K, U, N, H and R (used for moving, undo, notes, history and resolving).</p>}
        {error && <p className="kx-review-field-error">{error}</p>}
      </div>
    </Sheet>
  );
}

function Toggle({ label, hint, on, set }: { label: string; hint?: string; on: boolean; set: (on: boolean) => void }) {
  return (
    <label className="kx-review-setting">
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
      <input type="checkbox" role="switch" className="kx-review-switch" checked={on} onChange={(e) => set(e.target.checked)} />
    </label>
  );
}

function RenameSheet({ cx, onClose }: { cx: ReviewContext; onClose: () => void }) {
  const [title, setTitle] = useState(cx.spec.title);
  const [error, setError] = useState("");
  const save = () =>
    title.trim() && title.trim() !== cx.spec.title
      ? cx.calls.update(cx.spec.id, { title: title.trim() }).then(() => (cx.reload(), onClose()), (e) => setError(errorText(e)))
      : onClose();
  return (
    <Sheet title="Rename review" onClose={onClose} footer={<><Btn onClick={onClose}>Cancel</Btn><Btn primary disabled={!title.trim()} onClick={() => void save()}>Rename</Btn></>}>
      <form className="kx-review-form" onSubmit={(e) => (e.preventDefault(), void save())}>
        <label className="kx-review-field">
          <span>Name</span>
          <input className="kx-review-input" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        {error && <p className="kx-review-field-error">{error}</p>}
      </form>
    </Sheet>
  );
}

const FILE_TYPES = ["ris", "bib", "bibtex", "nbib", "txt", "xml", "csv", "tsv", "json", "medline"];
/** Records into the review: a literature run (with what it found), a file or library sources. */
function ImportSheet({ cx, tab: initial, onClose }: { cx: ReviewContext; tab?: "run" | "file" | "library"; onClose: () => void }) {
  const db = useSeam<LiteratureSearch>("org.key.literature.search");
  const [tab, setTab] = useState<"run" | "file" | "library">(initial ?? (db ? "run" : "file"));
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [runId, setRunId] = useState<string>();
  const [path, setPath] = useState<string>();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const runs = useLoad(async () => (db ? (await db.dbSearchApi(cx.invoke, cx.workspaceId)).runs(30) : ([] as RunSummary[])), [db, cx.invoke, cx.workspaceId]);
  const sources = useLoad(
    () => (tab === "library" ? libraryAction("library.source.list", { workspaceId: cx.workspaceId, limit: 300, offset: 0, sort: "added", descending: true } as never) as Promise<{ items: { id: string; title?: string; year?: number | null; authors?: string }[] }> : Promise.resolve({ items: [] })),
    [cx.workspaceId, tab],
  );
  const [filter, setFilter] = useState("");
  const shown = useMemo(() => (sources.value?.items ?? []).filter((s) => !filter || (s.title ?? "").toLowerCase().includes(filter.toLowerCase())), [sources.value, filter]);
  const run = runs.value?.find((r) => r.runId === runId);
  const go = async () => {
    setBusy(true);
    setError("");
    try {
      const report =
        tab === "run" && runId
          ? await cx.calls.importRun(cx.spec.id, runId, label.trim() || run?.label)
          : tab === "file" && path
            ? await cx.calls.importFile(cx.spec.id, path, label.trim() || undefined)
            : await cx.calls.addFromLibrary(cx.spec.id, [...picked], label.trim() || undefined);
      cx.notify(importText(report));
      cx.reload();
      onClose();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };
  const ready = tab === "run" ? !!runId : tab === "file" ? !!path : picked.size > 0;
  return (
    <Sheet
      title="Import records"
      subtitle="Duplicates are folded against the records already here and matched to your library."
      onClose={onClose}
      busy={busy}
      wide
      view={tab}
      footer={
        <>
          <Btn onClick={onClose}>Cancel</Btn>
          <Btn primary disabled={!ready || busy} onClick={() => void go()}>
            {busy ? "Importing…" : tab === "run" && run ? `Import ${run.total.toLocaleString()} records` : tab === "library" && picked.size ? `Import ${plural(picked.size, "source")}` : "Import"}
          </Btn>
        </>
      }
    >
      <div className="kx-review-form">
        <Segmented label="From" value={tab} onChange={setTab} options={[{ id: "run", label: "Database search" }, { id: "file", label: "File" }, { id: "library", label: "Library" }]} />
        {tab === "run" &&
          (!db ? (
            <LiteratureOff />
          ) : runs.error ? (
            <LoadError error={runs.error} retry={runs.reload} />
          ) : runs.value?.length ? (
            <List className="kx-review-pick" role="listbox" aria-label="Search runs" separators>
              {runs.value.map((r) => (
                <ListRow
                  key={r.runId}
                  role="option"
                  aria-selected={r.runId === runId}
                  selected={r.runId === runId}
                  onClick={() => setRunId(r.runId)}
                  leading={<Icon name="database" size={16} />}
                  detail={<span className="kx-truncate">{[formatTime(r.startedAt), Object.entries(r.perConnector).map(([c, n]) => `${c} ${n.toLocaleString()}`).join(", ")].filter(Boolean).join(" · ")}</span>}
                  trailing={<span className="kx-review-num">{r.total.toLocaleString()}</span>}
                >
                  <span className="kx-truncate">{r.label || "Search"}</span>
                </ListRow>
              ))}
            </List>
          ) : (
            <p className="kx-review-muted">No database searches yet. Run one from the review’s Searches tab or from Database search.</p>
          ))}
        {tab === "file" && (
          <div className="kx-review-file-pick">
            <Btn
              icon="upload"
              onClick={() =>
                void shellUi
                  .choosePath({ title: "Import records", filters: [{ name: "Records", extensions: FILE_TYPES }] } as never)
                  .then((p) => p && setPath(String(p)))
                  .catch(cx.fail)
              }
            >
              Choose file…
            </Btn>
            <span className="kx-review-muted kx-truncate">{path ?? "RIS, BibTeX, PubMed (.nbib, MEDLINE), EndNote XML, CSV, TSV or JSON"}</span>
          </div>
        )}
        {tab === "library" && (
          <>
            <label className="kx-review-search">
              <Icon name="search" size={14} />
              <input type="search" placeholder="Filter recent sources" aria-label="Filter sources" value={filter} onChange={(e) => setFilter(e.target.value)} />
            </label>
            {sources.error ? <LoadError error={sources.error} retry={sources.reload} /> : null}
            <List className="kx-review-pick" aria-label="Library sources" separators>
              {shown.map((s) => (
                <ListRow key={s.id} as="div" leading={<input type="checkbox" aria-label={s.title} checked={picked.has(s.id)} onChange={(e) => setPicked((x) => { const n = new Set(x); if (e.target.checked) n.add(s.id); else n.delete(s.id); return n; })} />} trailing={<span className="kx-review-num kx-review-muted">{s.year ?? ""}</span>}>
                  <span className="kx-truncate">{s.title || "Untitled"}</span>
                </ListRow>
              ))}
            </List>
            <p className="kx-review-hint">To send a selection, choose sources in the library and “Send to review…”.</p>
          </>
        )}
        <label className="kx-review-field">
          <span>Label for PRISMA</span>
          <input className="kx-review-input" placeholder={tab === "run" ? (run?.label ?? "MEDLINE (PubMed), 2026-12-01") : tab === "library" ? "Library" : "File name"} value={label} onChange={(e) => setLabel(e.target.value)} />
        </label>
        {error && <Banner>{error}</Banner>}
      </div>
    </Sheet>
  );
}

const COLUMN_LABEL: Record<string, string> = { tiab: "Title & abstract", ft: "Full text", ftReason: "Full-text reason", tiabFinal: "Final, title & abstract", ftFinal: "Final, full text", reason: "Exclusion reason", stage: "Stage", fulltext: "Retrieval" };
const showValue = (v: unknown): string => (v == null ? "–" : typeof v === "string" ? (DECISION_LABEL[v as Decision] ?? v) : typeof v === "object" ? Object.values(v as object).map(showValue).join(", ") : String(v));

/** A record: what it is, its decisions and its audit trail (`review.history`). */
function RecordSheet({ cx, rowId, onClose }: { cx: ReviewContext; rowId: string; onClose: () => void }) {
  const row = useLoad(() => cx.calls.row(cx.spec.databases.records, rowId), [cx.calls, rowId]);
  const history = useLoad(() => cx.calls.history(cx.spec.id, rowId), [cx.calls, cx.spec.id, rowId]);
  const rec = row.value ? recordOf(row.value) : undefined;
  const who = (id: string | null) => (id ? (cx.spec.team.find((p) => p.id === id)?.name ?? id) : "Key");
  const entries: HistoryEntry[] = [...(history.value ?? [])].reverse();
  return (
    <Sheet title={rec?.title ?? "Record"} subtitle={rec ? [rec.authors, rec.year, rec.venue].filter(Boolean).join(" · ") : undefined} onClose={onClose} wide footer={<Btn onClick={onClose}>Done</Btn>}>
      {row.error ? <LoadError error={row.error} retry={row.reload} /> : null}
      {rec && (
        <dl className="kx-review-facts">
          <dt>Stage</dt>
          <dd>{showValue(rec.stage)}</dd>
          {rec.duplicateOf && (
            <>
              <dt>Duplicate of</dt>
              <dd>
                {rec.duplicateOf}{" "}
                <button type="button" className="kx-review-link" onClick={() => void cx.calls.unfold(cx.spec.id, rec.id).then(() => (cx.reload(), row.reload()), cx.fail)}>
                  Not a duplicate
                </button>
              </dd>
            </>
          )}
          <dt>Retrieval</dt>
          <dd>{rec.fulltext ?? "–"}</dd>
        </dl>
      )}
      {rec?.abstract && <p className="kx-review-abstract kx-clamp-3">{rec.abstract}</p>}
      <SectionHeader title="History" count={entries.length} />
      {history.error ? (
        <LoadError error={history.error} retry={history.reload} />
      ) : entries.length ? (
        <ol className="kx-review-history">
          {entries.map((h) => (
            <li key={h.seq}>
              <span className="kx-review-num kx-review-muted">{formatTime(h.at)}</span>
              <span>
                <strong>{who(h.actor ?? h.person)}</strong> {h.person && h.actor && h.person !== h.actor ? `for ${who(h.person)} ` : ""}
                set {COLUMN_LABEL[h.columnId] ?? h.columnId} {h.before != null ? <>from {showValue(h.before)} </> : null}to <strong>{showValue(h.after)}</strong>
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="kx-review-muted">No decisions recorded yet.</p>
      )}
    </Sheet>
  );
}

/** The arbiter's sheet: each conflict with every reviewer's entry, and the final decision. */
function ConflictSheet({ cx, rowId, phase: given, onClose }: { cx: ReviewContext; rowId?: string; phase?: Phase; onClose: () => void }) {
  const list = useLoad(() => cx.calls.conflicts(cx.spec.id, cx.actor.id), [cx.calls, cx.spec.id, cx.actor.id]);
  const rows = (list.value ?? []).filter((r) => !rowId || r.id === rowId);
  const [at, setAt] = useState(0);
  const row = rows[Math.min(at, rows.length - 1)];
  const rec = row ? recordOf(row) : undefined;
  const phase: Phase = given ?? (rec && Object.keys(rec.ft.entries).length ? "ft" : "tiab");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const reasons = cx.spec.protocol.eligibility.filter((c) => c.kind === "exclude");
  const resolve = (d: Decision) => {
    if (!rec) return;
    setBusy(true);
    cx.calls
      .resolve(cx.spec.id, rec.id, cx.actor.id, phase, d, d === "out" && phase === "ft" ? reason : undefined)
      .then(() => {
        setBusy(false);
        setReason("");
        cx.reload();
        list.reload();
      })
      .catch((e) => (cx.fail(e), setBusy(false)));
  };
  return (
    <Sheet title="Resolve conflicts" subtitle={rows.length ? `${at + 1} of ${rows.length}` : undefined} onClose={onClose} wide busy={busy} leading={rows.length > 1 ? <><Btn small quiet icon="chevronLeft" onClick={() => setAt((i) => Math.max(0, i - 1))}>Previous</Btn><Btn small quiet onClick={() => setAt((i) => Math.min(rows.length - 1, i + 1))}>Next</Btn></> : undefined} footer={<Btn onClick={onClose}>Done</Btn>}>
      {list.error ? <LoadError error={list.error} retry={list.reload} /> : null}
      {!cx.isArbiter && <Banner tone="info">Only the lead and arbiters resolve conflicts. Change who you are working as, or allow any reviewer in Review settings.</Banner>}
      {list.value && !rec ? (
        <p className="kx-review-muted">No conflicts. Reviewers agree on every record decided so far.</p>
      ) : rec ? (
        <div className="kx-review-conflict">
          <h3 className="kx-clamp-2">{rec.title}</h3>
          <p className="kx-review-muted">{[rec.authors, rec.year, rec.venue].filter(Boolean).join(" · ")}</p>
          {rec.abstract && <p className="kx-review-abstract kx-clamp-3">{rec.abstract}</p>}
          <SectionHeader title={phase === "tiab" ? "Title and abstract decisions" : "Full-text decisions"} />
          <List density="compact">
            {Object.entries(rec[phase].entries).map(([p, d]) => (
              <ListRow key={p} trailing={<Capsule tone={d === "in" ? "green" : d === "out" ? "red" : "amber"}>{DECISION_LABEL[d as Decision] ?? d}</Capsule>} detail={phase === "ft" && rec.ftReason.entries[p] ? (reasons.find((r) => r.id === rec.ftReason.entries[p])?.label ?? rec.ftReason.entries[p]) : undefined}>
                {cx.spec.team.find((t) => t.id === p)?.name ?? p}
              </ListRow>
            ))}
          </List>
          {phase === "ft" && reasons.length > 0 && (
            <label className="kx-review-field">
              <span>Reason, if excluded</span>
              <select className="kx-review-select" value={reason} onChange={(e) => setReason(e.target.value)}>
                <option value="">Choose a reason</option>
                {reasons.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="kx-review-decisions" role="group" aria-label="Final decision">
            {(["in", "out", "maybe"] as Decision[]).map((d) => (
              <button key={d} type="button" className="kx-review-decision" data-decision={d} disabled={busy || !cx.isArbiter || (d === "out" && phase === "ft" && reasons.length > 0 && !reason)} onClick={() => resolve(d)}>
                {DECISION_LABEL[d]}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </Sheet>
  );
}

function NoteSheet({ cx, rowId, onClose }: { cx: ReviewContext; rowId: string; onClose: () => void }) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  return (
    <Sheet title="Note" subtitle="Kept with the record and its history." onClose={onClose} footer={<><Btn onClick={onClose}>Cancel</Btn><Btn primary disabled={!text.trim()} onClick={() => void cx.calls.note(cx.spec.id, rowId, cx.actor.id, text.trim()).then(() => (cx.notify("Note saved"), onClose()), (e) => setError(errorText(e)))}>Save note</Btn></>}>
      <textarea className="kx-review-textarea" rows={5} autoFocus aria-label="Note" value={text} onChange={(e) => setText(e.target.value)} />
      {error && <p className="kx-review-field-error">{error}</p>}
    </Sheet>
  );
}

function ChecklistSheet({ cx, onClose }: { cx: ReviewContext; onClose: () => void }) {
  const list = useLoad(() => cx.calls.checklist(cx.spec.id), [cx.calls, cx.spec.id]);
  const sections = useMemo(() => {
    const out = new Map<string, NonNullable<typeof list.value>["items"]>();
    for (const i of list.value?.items ?? []) out.set(i.section, [...(out.get(i.section) ?? []), i]);
    return [...out];
  }, [list.value]);
  return (
    <Sheet title="PRISMA 2020 checklist" subtitle="Each item’s status from the review itself." onClose={onClose} wide footer={<Btn onClick={onClose}>Done</Btn>}>
      {list.error ? <LoadError error={list.error} retry={list.reload} /> : null}
      {sections.map(([section, items]) => (
        <section key={section}>
          <SectionHeader title={section} count={items.length} />
          <List density="compact">
            {items.map((i) => (
              <ListRow key={i.id} leading={<span className="kx-review-num kx-review-muted">{i.id}</span>} trailing={<Capsule tone={i.status === "done" ? "green" : i.status === "partial" ? "amber" : "grey"}>{i.status === "done" ? "Reported" : i.status === "partial" ? "Partly" : "To do"}</Capsule>}>
                <span className="kx-truncate" title={i.label}>
                  {i.label}
                </span>
              </ListRow>
            ))}
          </List>
        </section>
      ))}
    </Sheet>
  );
}

function MigrateSheet({ cx, onClose }: { cx: ReviewContext; onClose: () => void }) {
  const [path, setPath] = useState<string>();
  const preview = useLoad(() => (path ? cx.calls.migratePreview(cx.spec.id, path) : Promise.resolve(undefined)), [cx.calls, cx.spec.id, path]);
  return (
    <Sheet title="Import from Covidence or Rayyan" subtitle="A CSV export of an in-progress review: records, decisions and reasons." onClose={onClose} footer={<Btn onClick={onClose}>Close</Btn>}>
      <div className="kx-review-file-pick">
        <Btn icon="upload" onClick={() => void shellUi.choosePath({ title: "Covidence or Rayyan export", filters: [{ name: "CSV", extensions: ["csv"] }] } as never).then((p) => p && setPath(String(p)), cx.fail)}>
          Choose CSV…
        </Btn>
        <span className="kx-review-muted kx-truncate">{path ?? "No file chosen"}</span>
      </div>
      {preview.error ? <LoadError error={preview.error} /> : preview.value ? <pre className="kx-review-log">{JSON.stringify(preview.value, null, 2)}</pre> : null}
      <p className="kx-review-hint">Exported on {formatDate(Date.now())} or earlier from Covidence (Export › Screening) or Rayyan (Export › CSV with decisions).</p>
    </Sheet>
  );
}
