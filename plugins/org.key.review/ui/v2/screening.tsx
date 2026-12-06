// Title-and-abstract and full-text screening over the records database. The queue is a window
// of the database for this window's person (blind person cells are masked by the engine); the
// record reads on the right with the decision bar under it. Keyboard first, as in v1:
//   I include · E exclude · M maybe (the keys are a review setting) · 1–9 the exclusion reason
//   at full text · J/→ next · K/← previous · U or ⌘Z undo my last decision · N note ·
//   H history · R resolve (arbiter) · ? the keys · Esc closes the reason picker.
// `review.decide` writes the person's entry, recomputes agreement and moves the stage (Rust).
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { List, ListRow } from "../../../../apps/key-office/packages/design-system/src";
import { shellUi } from "../../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { Icon } from "../../../../apps/key-office/apps/key/src/renderer/icons";
import type { ReviewContext } from "./ReviewTab";
import { Banner, Btn, Capsule, Empty, Kbd, LoadError, Segmented, useLoad } from "./kit";
import { DECISION_LABEL, errorText, plural, recordOf, settingsOf, type Decision, type Phase, type RecordView, type Row } from "./model";

type Filter = "mine" | "all" | "conflicts" | "decided";
const PAGE = 200;
const NONE: Row[] = [];

/** The records database's view for a phase and filter (lowercase filter kinds, views.rs). */
export function queueView(phase: Phase, filter: Filter, viewer: string) {
  const stage = { kind: "condition", column: "stage", op: "is", value: phase === "tiab" ? "screening" : "fulltext" };
  const extra =
    filter === "mine"
      ? { kind: "condition", column: phase, op: "notMine", value: viewer }
      : filter === "decided"
        ? { kind: "condition", column: phase, op: "mine", value: viewer }
        : filter === "conflicts"
          ? { kind: "condition", column: phase, op: "conflict", value: null }
          : null;
  // Conflicts stay listed after the stage moves on only while unresolved, so they keep the stage.
  return { viewer, filter: extra ? { kind: "all", filters: [stage, extra] } : stage, sorts: [{ column: "title" }] };
}

export function ScreeningPanel(cx: ReviewContext & { phase: Phase }) {
  const { calls, spec, actor, phase, isArbiter } = cx;
  const settings = settingsOf(spec.protocol);
  const [filter, setFilter] = useState<Filter>("mine");
  const queue = useLoad(() => calls.window(spec.databases.records, queueView(phase, filter, actor.id), 0, PAGE), [calls, spec.databases.records, phase, filter, actor.id]);
  const rows = queue.value?.rows ?? NONE;
  const [index, setIndex] = useState(0);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [help, setHelp] = useState(false);
  // Records decided in this session stay in place (v1's session order) until the filter changes.
  const [decided, setDecided] = useState<Record<string, Decision | null>>({});
  const [list, setList] = useState<Row[]>([]);
  const decidedRef = useRef(decided);
  decidedRef.current = decided;
  useEffect(() => {
    setDecided({});
    setList([]);
    setIndex(0);
  }, [phase, filter, actor.id]);
  // The session's order: rows keep their place; rows decided here stay until the filter changes.
  useEffect(
    () =>
      setList((prev) => {
        const fresh = new Map(rows.map((r) => [r.id, r]));
        const known = new Set(prev.map((r) => r.id));
        if (!rows.length && !prev.length) return prev;
        return [...prev.filter((r) => fresh.has(r.id) || r.id in decidedRef.current).map((r) => fresh.get(r.id) ?? r), ...rows.filter((r) => !known.has(r.id))];
      }),
    [rows],
  );
  const at = Math.min(index, Math.max(0, list.length - 1));
  const row = list[at];
  const record = row ? recordOf(row) : undefined;
  const reasons = spec.protocol.eligibility.filter((c) => c.kind === "exclude");
  const maybeAllowed = settings.maybe[phase];
  const mine = record ? (decided[record.id] !== undefined ? decided[record.id] : (record[phase].entries[actor.id] as Decision | undefined)) : undefined;

  const move = useCallback((step: number) => setIndex((i) => Math.max(0, Math.min(list.length - 1, i + step))), [list.length]);
  const decide = useCallback(
    async (decision: Decision | null, reason?: string) => {
      if (!record || busy) return;
      if (decision === "out" && phase === "ft" && reasons.length && !reason) return setPicking(true);
      setBusy(true);
      setError(undefined);
      try {
        await calls.decide(spec.id, record.id, actor.id, phase, decision, reason);
        setDecided((d) => ({ ...d, [record.id]: decision }));
        setPicking(false);
        if (decision && settings.autoAdvance) move(1);
        cx.reload();
      } catch (e) {
        setError(e);
      } finally {
        setBusy(false);
      }
    },
    [record, busy, phase, reasons.length, calls, spec.id, actor.id, settings.autoAdvance, move, cx],
  );
  const undo = useCallback(() => {
    void calls
      .undoDecision(spec.id, actor.id)
      .then((d) => {
        if (d) {
          setDecided((x) => ({ ...x, [d.rowId]: null }));
          const i = list.findIndex((r) => r.id === d.rowId);
          if (i >= 0) setIndex(i);
        }
        cx.reload();
      })
      .catch(() => (record && mine ? decide(null) : setError(Error("Nothing to undo"))));
  }, [calls, spec.id, actor.id, list, cx, record, mine, decide]);
  const keys = settings.keys;
  const onKey = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).closest("input, textarea, select, [contenteditable]")) return;
    const k = e.key.toLowerCase();
    if ((e.metaKey || e.ctrlKey) && k === "z") return e.preventDefault(), undo();
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const take = () => e.preventDefault();
    if (picking) {
      const n = Number(k);
      if (n >= 1 && n <= reasons.length) return take(), void decide("out", reasons[n - 1].id);
      if (k === "0" && reasons.length) return take(), void decide("out", reasons[reasons.length - 1].id);
      if (k === "escape") return take(), setPicking(false);
      return;
    }
    if (k === keys.in) return take(), void decide("in");
    if (k === keys.out) return take(), void decide("out");
    if (k === keys.maybe && maybeAllowed) return take(), void decide("maybe");
    if (k === "j" || k === "arrowright" || k === "arrowdown") return take(), move(1);
    if (k === "k" || k === "arrowleft" || k === "arrowup") return take(), move(-1);
    if (k === "u") return take(), undo();
    if (k === "n" && record) return take(), cx.open({ kind: "note", rowId: record.id });
    if (k === "h" && record) return take(), cx.open({ kind: "record", rowId: record.id });
    if (k === "r" && record && isArbiter) return take(), cx.open({ kind: "conflicts", rowId: record.id, phase });
    if (k === "?") return take(), setHelp((h) => !h);
  };
  const filters: { id: Filter; label: string }[] = [
    { id: "mine", label: "To screen" },
    { id: "decided", label: "Decided" },
    ...(isArbiter ? [{ id: "conflicts" as const, label: "Conflicts" }] : []),
    { id: "all", label: "All" },
  ];
  return (
    <div className="kx-review-split" tabIndex={0} onKeyDown={onKey} aria-label={phase === "tiab" ? "Title and abstract screening" : "Full-text screening"}>
      <section className="kx-review-queue" aria-label="Records">
        <div className="kx-review-toolbar">
          <Segmented label="Show" value={filter} options={filters} onChange={setFilter} size="small" />
          <span className="kx-review-spacer" />
          <span className="kx-review-muted kx-review-num" aria-live="polite">
            {queue.value ? `${list.length ? at + 1 : 0} of ${Math.max(list.length, queue.value.total).toLocaleString()}` : ""}
          </span>
        </div>
        {queue.error ? <LoadError error={queue.error} retry={queue.reload} /> : null}
        {queue.value && !list.length ? (
          <Empty icon="screening" title={filter === "mine" ? "Nothing waiting for you" : filter === "conflicts" ? "No conflicts" : "No records here"}>
            {filter === "mine" ? (phase === "tiab" ? "Every record at title and abstract has your decision. Records that pass move on to full text." : "Every full text has your decision.") : "Choose another filter above."}
          </Empty>
        ) : (
          <List className="kx-review-queue-list" separators role="listbox" aria-label="Records to screen">
            {list.map((r, i) => {
              const rec = recordOf(r);
              const d = r.id in decided ? decided[r.id] : (rec[phase].entries[actor.id] as Decision | undefined);
              return (
                <ListRow
                  key={r.id}
                  role="option"
                  aria-selected={i === at}
                  selected={i === at}
                  onClick={() => setIndex(i)}
                  leading={<DecisionDot decision={d ?? null} />}
                  detail={<span className="kx-truncate">{[rec.authors.split(";")[0], rec.year, rec.venue].filter(Boolean).join(" · ")}</span>}
                >
                  <span className="kx-truncate">{rec.title}</span>
                </ListRow>
              );
            })}
          </List>
        )}
      </section>
      <section className="kx-review-reader" aria-label="Record">
        {record ? (
          <>
            <div className="kx-review-scroll">
              <RecordCard cx={cx} record={record} phase={phase} />
            </div>
            {error ? <Banner action={<Btn small onClick={() => setError(undefined)}>Dismiss</Btn>}>{errorText(error)}</Banner> : null}
            <DecisionBar
              phase={phase}
              mine={mine ?? null}
              keys={keys}
              maybeAllowed={maybeAllowed}
              picking={picking}
              reasons={reasons}
              busy={busy}
              onDecide={(d, reason) => void decide(d, reason)}
              onPick={setPicking}
              onUndo={undo}
              onMove={move}
              onHelp={() => setHelp((h) => !h)}
              conflict={isArbiter && (record[phase].hidden > 0 || new Set(Object.values(record[phase].entries)).size > 1) ? () => cx.open({ kind: "conflicts", rowId: record.id, phase }) : undefined}
            />
            {help && <KeysCard keys={keys} phase={phase} maybe={maybeAllowed} arbiter={isArbiter} onClose={() => setHelp(false)} />}
          </>
        ) : (
          queue.value && <div className="kx-review-reader-empty" />
        )}
      </section>
    </div>
  );
}

function DecisionDot({ decision }: { decision: Decision | null }) {
  return <span className="kx-review-dot" data-decision={decision ?? "none"} aria-label={decision ? DECISION_LABEL[decision] : "Not decided"} />;
}

/** The record as it reads for screening, with the full-text tools at full text. */
export function RecordCard({ cx, record, phase }: { cx: ReviewContext; record: RecordView; phase: Phase }) {
  const { spec } = cx;
  const found = record.found.map((id) => spec.searches.find((s) => s.id === id)?.label ?? id);
  const others = record[phase];
  return (
    <article className="kx-review-record">
      <div className="kx-review-record-meta">
        <Capsule tone={record.stage === "included" ? "green" : record.stage === "excluded" ? "red" : record.stage === "duplicate" ? "grey" : "accent"}>{stageText(record.stage)}</Capsule>
        {found.length > 0 && <span className="kx-review-muted kx-truncate">Found by {found.join(", ")}</span>}
      </div>
      <h2 className="kx-review-record-title">{record.title}</h2>
      <p className="kx-review-record-by">{[record.authors, record.year, record.venue].filter(Boolean).join(" · ")}</p>
      {record.doi && (
        <button type="button" className="kx-review-link" onClick={() => void shellUi.openUrl({ url: record.doi }).catch(() => {})}>
          {record.doi.replace(/^https?:\/\/(dx\.)?doi\.org\//, "doi:")}
        </button>
      )}
      {phase === "ft" && <FullTextTools cx={cx} record={record} />}
      {record.abstract ? <p className="kx-review-abstract">{record.abstract}</p> : <p className="kx-review-muted">No abstract. Decide from the title, or open the full text.</p>}
      {record.keywords && <p className="kx-review-keywords">{record.keywords}</p>}
      <dl className="kx-review-facts" aria-label="Decisions">
        <dt>Your decision</dt>
        <dd>{others.entries[cx.actor.id] ? DECISION_LABEL[others.entries[cx.actor.id] as Decision] : "None yet"}</dd>
        <dt>Other reviewers</dt>
        <dd>
          {Object.entries(others.entries)
            .filter(([p]) => p !== cx.actor.id)
            .map(([p, d]) => `${spec.team.find((t) => t.id === p)?.name ?? p}: ${DECISION_LABEL[d as Decision] ?? d}`)
            .join(", ") || (others.hidden ? `${plural(others.hidden, "decision")} hidden (blind screening)` : "None yet")}
        </dd>
        {record[phase === "tiab" ? "tiabFinal" : "ftFinal"] && (
          <>
            <dt>Final</dt>
            <dd>{DECISION_LABEL[record[phase === "tiab" ? "tiabFinal" : "ftFinal"] as Decision]}</dd>
          </>
        )}
      </dl>
      <div className="kx-review-record-actions">
        <Btn small quiet icon="auditTrail" onClick={() => cx.open({ kind: "record", rowId: record.id })}>
          History
        </Btn>
        <Btn small quiet icon="comment" onClick={() => cx.open({ kind: "note", rowId: record.id })}>
          Note
        </Btn>
        {record.source && (
          <Btn small quiet icon="external" onClick={() => void shellUi.openSource({ workspaceId: cx.workspaceId, sourceId: record.source!, title: record.title }).catch(cx.fail)}>
            Open source
          </Btn>
        )}
      </div>
    </article>
  );
}
const stageText = (s: string) => ({ identified: "Identified", duplicate: "Duplicate", screening: "Title & abstract", fulltext: "Full text", included: "Included", excluded: "Excluded" })[s] ?? s;

/** Full text: open it in Key's reader, attach a PDF, ask Key to find it, or mark it not retrieved. */
export function FullTextTools({ cx, record }: { cx: ReviewContext; record: RecordView }) {
  const status = (record.fulltext ?? "") as "found" | "requested" | "notRetrieved" | "";
  const set = (s: "found" | "requested" | "notRetrieved") => void cx.calls.retrieval(cx.spec.id, record.id, s).then(cx.reload, cx.fail);
  const attach = async () => {
    const path = await shellUi.choosePath({ title: "Attach the full text", filters: [{ name: "PDF", extensions: ["pdf"] }] } as never);
    if (path) await cx.calls.attachFullText(cx.spec.id, record.id, String(path)).then(() => (set("found"), cx.notify("Full text attached")), cx.fail);
  };
  // Key's PDF finder runs as a job: its progress shows on the button until it ends.
  const [finding, setFinding] = useState<string>();
  const find = async () => {
    try {
      setFinding("Looking…");
      const { jobId } = await cx.calls.findFullTexts(cx.spec.id, [record.id], cx.actor.id);
      for (;;) {
        await new Promise((r) => setTimeout(r, 900));
        const s = await cx.calls.findStatus(jobId);
        if (s.finished || (s.total && s.done >= s.total)) {
          const byHand = Object.values((s.pages ?? {}) as Record<string, string>);
          if (s.found) cx.notify("Full text found and attached");
          else if (byHand[0]) {
            cx.notify("No PDF could be fetched. The publisher's page opens for you to get it.");
            void shellUi.openUrl({ url: byHand[0], placement: "beside", fromViewId: cx.viewId }).catch(() => {});
          } else cx.notify("No full text found. Attach the PDF, or mark it requested.");
          break;
        }
        setFinding(s.total ? `${s.done} of ${s.total}` : "Looking…");
      }
      cx.reload();
    } catch (e) {
      cx.fail(e);
    } finally {
      setFinding(undefined);
    }
  };
  return (
    <div className="kx-review-fulltext" aria-label="Full text">
      <Icon name="fullText" size={16} />
      <span className="kx-truncate">{record.source ? "Full text in your library" : status === "found" ? "Found, not attached yet" : status === "notRetrieved" ? "Not retrieved" : status === "requested" ? "Requested from the authors or library" : "No full text yet"}</span>
      <span className="kx-review-spacer" />
      {record.source ? (
        <Btn small onClick={() => void shellUi.openSource({ workspaceId: cx.workspaceId, sourceId: record.source!, title: record.title, read: true, placement: "beside", fromViewId: cx.viewId }).catch(cx.fail)}>
          Open beside
        </Btn>
      ) : (
        <>
          <Btn small onClick={() => void attach().catch(cx.fail)}>Attach PDF…</Btn>
          <Btn small quiet disabled={!!finding} onClick={() => void find()}>
            {finding ?? "Find"}
          </Btn>
        </>
      )}
      <Segmented
        label="Retrieval"
        size="small"
        value={status || ("none" as never)}
        options={[
          { id: "found", label: "Found" },
          { id: "requested", label: "Requested" },
          { id: "notRetrieved", label: "Not retrieved", title: "Counted as “reports not retrieved” in PRISMA" },
        ]}
        onChange={set}
      />
    </div>
  );
}

function DecisionBar({ phase, mine, keys, maybeAllowed, picking, reasons, busy, onDecide, onPick, onUndo, onMove, onHelp, conflict }: {
  phase: Phase;
  mine: Decision | null;
  keys: { in: string; out: string; maybe: string };
  maybeAllowed: boolean;
  picking: boolean;
  reasons: { id: string; label: string }[];
  busy: boolean;
  onDecide: (d: Decision | null, reason?: string) => void;
  onPick: (on: boolean) => void;
  onUndo: () => void;
  onMove: (step: number) => void;
  onHelp: () => void;
  conflict?: () => void;
}) {
  if (picking)
    return (
      <div className="kx-review-decide" data-picking role="group" aria-label="Exclusion reason">
        <span className="kx-review-decide-prompt">Why exclude?</span>
        <div className="kx-review-reasons">
          {reasons.map((r, i) => (
            <button key={r.id} type="button" className="kx-review-reason" disabled={busy} onClick={() => onDecide("out", r.id)}>
              <Kbd>{i + 1}</Kbd>
              <span className="kx-truncate">{r.label}</span>
            </button>
          ))}
        </div>
        <Btn small quiet onClick={() => onPick(false)}>
          Cancel <Kbd>esc</Kbd>
        </Btn>
      </div>
    );
  const button = (d: Decision, key: string) => (
    <button type="button" className="kx-review-decision" data-decision={d} aria-pressed={mine === d} disabled={busy} onClick={() => onDecide(mine === d ? null : d)} title={`${DECISION_LABEL[d]} (${key.toUpperCase()})`}>
      <span>{DECISION_LABEL[d]}</span>
      <Kbd>{key.toUpperCase()}</Kbd>
    </button>
  );
  return (
    <div className="kx-review-decide" role="group" aria-label={phase === "tiab" ? "Title and abstract decision" : "Full-text decision"}>
      <button type="button" className="kx-review-icon" aria-label="Previous record (K)" title="Previous (K)" onClick={() => onMove(-1)}>
        <Icon name="chevronLeft" size={16} />
      </button>
      <div className="kx-review-decisions">
        {button("in", keys.in)}
        {button("out", keys.out)}
        {maybeAllowed && button("maybe", keys.maybe)}
      </div>
      <button type="button" className="kx-review-icon" aria-label="Next record (J)" title="Next (J)" onClick={() => onMove(1)}>
        <Icon name="chevronRight" size={16} />
      </button>
      <span className="kx-review-spacer" />
      {conflict && (
        <Btn small onClick={conflict} title="Resolve (R)">
          Resolve…
        </Btn>
      )}
      <button type="button" className="kx-review-icon" aria-label="Undo my last decision (U)" title="Undo my last decision (U, ⌘Z)" onClick={onUndo}>
        <Icon name="undo" size={16} />
      </button>
      <button type="button" className="kx-review-icon" aria-label="Keyboard keys (?)" title="Keys (?)" onClick={onHelp}>
        <Icon name="info" size={16} />
      </button>
    </div>
  );
}

function KeysCard({ keys, phase, maybe, arbiter, onClose }: { keys: { in: string; out: string; maybe: string }; phase: Phase; maybe: boolean; arbiter: boolean; onClose: () => void }) {
  const rows: [string, string][] = [
    [keys.in.toUpperCase(), "Include"],
    [keys.out.toUpperCase(), phase === "ft" ? "Exclude, then 1–9 for the reason" : "Exclude"],
    ...(maybe ? ([[keys.maybe.toUpperCase(), "Maybe"]] as [string, string][]) : []),
    ["J  →", "Next record"],
    ["K  ←", "Previous record"],
    ["U  ⌘Z", "Undo my last decision"],
    ["N", "Note on this record"],
    ["H", "History of this record"],
    ...(arbiter ? ([["R", "Resolve a conflict"]] as [string, string][]) : []),
    ["?", "Show or hide these keys"],
  ];
  return (
    <div className="kx-review-keys" role="dialog" aria-label="Screening keys">
      <header>
        <strong>Keys</strong>
        <button type="button" className="kx-review-icon" aria-label="Close" onClick={onClose}>
          <Icon name="close" size={12} />
        </button>
      </header>
      <dl>
        {rows.map(([k, v]) => (
          <div key={v}>
            <dt>
              <Kbd>{k}</Kbd>
            </dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
