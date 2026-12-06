// Risk of bias: a tool package per database (rob-tools/*.json). Studies on the left; on the
// right the assessment, domain by domain: the signalling questions with the tool's official
// wording quoted as published (never edited) and Key's short label kept apart, the answer
// choices, the algorithm's suggested judgement with its reason, and the judgement, which may
// differ from the suggestion only with a reason (`review.rob.judge` refuses it otherwise).
// Keys: J/↓ K/↑ move between questions · 1–9 answer · Enter takes the suggestion ·
// ⌥↓/⌥↑ or ⌘↩ next/previous study.
import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { List, ListRow, SectionHeader } from "../../../../apps/key-office/packages/design-system/src";
import type { ReviewContext } from "./ReviewTab";
import { Banner, Btn, Capsule, Empty, Kbd, LoadError, Sheet, useLoad } from "./kit";
import { errorText, type Assessment, type Condition, type DomainState, type Level, type RobItem, type RobTool } from "./model";

export const levelTone = (level?: Level) => (level?.tone === "green" ? "green" : level?.tone === "red" || level?.tone === "critical" ? "red" : level?.tone === "amber" || level?.tone === "yellow" ? "amber" : "grey");

/** Whether an item is asked, from the answers so far (the package's `ask` condition). */
export function asked(cond: Condition | null, answers: Record<string, string>): boolean {
  if (!cond) return true;
  if ("item" in cond) return cond.in.includes(answers[cond.item] ?? "");
  if ("any" in cond) return cond.any.some((c) => asked(c, answers));
  return cond.all.every((c) => asked(c, answers));
}

export function RobPanel(cx: ReviewContext) {
  const { spec } = cx;
  const toolIds = Object.keys(spec.databases.rob);
  const [toolId, setToolId] = useState<string | undefined>(toolIds[0]);
  const [adding, setAdding] = useState(false);
  const current = toolIds.includes(toolId ?? "") ? toolId! : toolIds[0];
  if (!current || adding) return <ToolChooser cx={cx} onDone={(id) => (setAdding(false), id && setToolId(id))} canCancel={!!current} />;
  return <Assessments key={current} cx={cx} toolId={current} toolIds={toolIds} onTool={setToolId} onAdd={() => setAdding(true)} />;
}

function ToolChooser({ cx, onDone, canCancel }: { cx: ReviewContext; onDone: (toolId?: string) => void; canCancel: boolean }) {
  const tools = useLoad(() => cx.calls.robTools(cx.spec.id), [cx.calls, cx.spec.id]);
  const [busy, setBusy] = useState<string>();
  const used = new Set(Object.keys(cx.spec.databases.rob));
  return (
    <div className="kx-review-scroll">
      <div className="kx-review-measure">
        <SectionHeader title="Choose a risk-of-bias tool" actions={canCancel ? <Btn small quiet onClick={() => onDone()}>Cancel</Btn> : undefined} />
        <p className="kx-review-muted kx-review-gutter">Each tool becomes a database with a row per included study (or per result, for RoB 2). The wording is the publisher’s; Key adds only short labels.</p>
        {tools.error ? <LoadError error={tools.error} retry={tools.reload} /> : null}
        <List separators>
          {(tools.value ?? []).map((t) => (
            <ListRow
              key={t.id}
              detail={<span className="kx-truncate">{[t.custom ? "Saved in this review" : null, t.design, t.version, t.licence?.name, t.itemsPending ? "labels only for now" : t.licence?.wording === "labels" ? "Key’s labels, official wording at the publisher" : null].filter(Boolean).join(" · ")}</span>}
              trailing={
                used.has(t.id) ? (
                  <Capsule tone="green">In use</Capsule>
                ) : (
                  <Btn
                    small
                    disabled={!!busy}
                    onClick={() => {
                      setBusy(t.id);
                      cx.calls
                        .robSetup(cx.spec.id, t.id)
                        .then(() => (cx.reload(), onDone(t.id)))
                        .catch((e) => (cx.fail(e), setBusy(undefined)));
                    }}
                  >
                    {busy === t.id ? "Setting up…" : "Use"}
                  </Btn>
                )
              }
            >
              <span className="kx-truncate">
                {t.title || t.name}
                {t.draft ? <span className="kx-review-muted"> · draft</span> : null}
              </span>
            </ListRow>
          ))}
        </List>
      </div>
    </div>
  );
}

function Assessments({ cx, toolId, toolIds, onTool, onAdd }: { cx: ReviewContext; toolId: string; toolIds: string[]; onTool: (id: string) => void; onAdd: () => void }) {
  const { calls, spec } = cx;
  const tool = useLoad(() => calls.robTool(toolId, spec.id), [calls, toolId, spec.id]);
  const list = useLoad(() => calls.robAssessments(spec.id, toolId), [calls, spec.id, toolId]);
  const [rowId, setRowId] = useState<string>();
  const [report, setReport] = useState(false);
  const rows = list.value ?? [];
  const at = Math.max(0, rows.findIndex((r) => r.rowId === rowId));
  const row = rows[at];
  const t = tool.value;
  const levelOf = (id: string | null) => t?.levels.find((l) => l.id === id);
  const replace = (a: Assessment) => list.set(rows.map((r) => (r.rowId === a.rowId ? a : r)));
  const step = (n: number) => rows.length && setRowId(rows[Math.max(0, Math.min(rows.length - 1, at + n))].rowId);
  return (
    <div className="kx-review-column">
      <div className="kx-review-toolbar kx-review-wrap">
        {toolIds.length > 1 ? (
          <select className="kx-review-select" aria-label="Tool" value={toolId} onChange={(e) => onTool(e.target.value)}>
            {toolIds.map((id) => (
              <option key={id} value={id}>
                {id === toolId && t ? t.name : id}
              </option>
            ))}
          </select>
        ) : (
          <strong className="kx-review-toolbar-title kx-truncate" title={t?.title}>
            {t?.name ?? toolId}
          </strong>
        )}
        {t?.draft && <Capsule tone="amber">Draft</Capsule>}
        <span className="kx-review-spacer" />
        <Btn quiet icon="plus" onClick={onAdd}>
          <span className="kx-review-hide-narrow">Add tool…</span>
        </Btn>
        <Btn quiet icon="doc" onClick={() => setReport(true)}>
          <span className="kx-review-hide-narrow">Report</span>
        </Btn>
        <Btn icon="share" onClick={() => cx.open({ kind: "outputs", output: { kind: "rob", toolId, as: "traffic" } })}>
          <span className="kx-review-hide-narrow">Plots…</span>
        </Btn>
      </div>
      {tool.error || list.error ? <LoadError error={tool.error ?? list.error} retry={() => (tool.reload(), list.reload())} /> : null}
      {list.value && !rows.length ? (
        <Empty icon="riskOfBias" title="No studies to assess yet" action={<Btn onClick={() => void calls.includeStudies(spec.id).then(() => list.reload(), cx.fail)}>Add included studies</Btn>}>
          Studies appear here once they are included at full text.
        </Empty>
      ) : (
        <div className="kx-review-split">
          <section className="kx-review-queue" aria-label="Studies">
            <List separators role="listbox" aria-label="Studies">
              {rows.map((a) => {
                const lvl = levelOf(a.overall.judgement ?? a.overall.suggested);
                const open = a.domains.reduce((n, d) => n + d.open.length, 0);
                return (
                  <ListRow
                    key={a.rowId}
                    role="option"
                    aria-selected={a === row}
                    selected={a === row}
                    onClick={() => setRowId(a.rowId)}
                    leading={<span className="kx-review-dot" data-tone={levelTone(lvl)} aria-hidden="true" />}
                    detail={<span className="kx-truncate">{a.overall.judgement ? `Overall: ${lvl?.label}` : open ? `${open} questions open` : t?.scored ? `${a.overall.stars ?? 0} stars` : "Overall not judged"}</span>}
                  >
                    <span className="kx-truncate">{a.study}</span>
                  </ListRow>
                );
              })}
            </List>
          </section>
          <section className="kx-review-reader" aria-label="Assessment">
            {row && t ? <AssessmentForm key={row.rowId} cx={cx} tool={t} a={row} onChange={replace} onStep={step} /> : null}
          </section>
        </div>
      )}
      {report && <ReportSheet cx={cx} toolId={toolId} onClose={() => setReport(false)} />}
    </div>
  );
}

function AssessmentForm({ cx, tool, a, onChange, onStep }: { cx: ReviewContext; tool: RobTool; a: Assessment; onChange: (a: Assessment) => void; onStep: (n: number) => void }) {
  const { calls, spec, actor } = cx;
  const [focus, setFocus] = useState(0);
  const [error, setError] = useState<unknown>();
  const root = useRef<HTMLDivElement>(null);
  const items = useMemo(() => tool.domains.flatMap((d) => d.items.filter((i) => asked(i.ask, a.answers)).map((i) => ({ domain: d.id, item: i }))), [tool, a.answers]);
  const answer = (item: RobItem, value: string | null) =>
    calls.robAnswer(spec.id, tool.id, a.rowId, actor.id, item.id, value).then(onChange, setError);
  const judge = (domain: string, level: string | null, reason?: string, support?: string) =>
    calls.robJudge(spec.id, tool.id, a.rowId, actor.id, domain, level, reason, support).then(onChange, (e) => (setError(e), Promise.reject(e)));
  const onKey = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).closest("input, textarea, select")) return;
    const k = e.key.toLowerCase();
    if ((e.altKey && k === "arrowdown") || ((e.metaKey || e.ctrlKey) && k === "enter")) return e.preventDefault(), onStep(1);
    if (e.altKey && k === "arrowup") return e.preventDefault(), onStep(-1);
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const cur = items[focus];
    if (k === "j" || k === "arrowdown") return e.preventDefault(), setFocus((f) => Math.min(items.length - 1, f + 1));
    if (k === "k" || k === "arrowup") return e.preventDefault(), setFocus((f) => Math.max(0, f - 1));
    const n = Number(k);
    if (cur && n >= 1) {
      const choice = tool.answers[cur.item.answers]?.[n - 1];
      if (choice) return e.preventDefault(), void answer(cur.item, choice.id).then(() => setFocus((f) => Math.min(items.length - 1, f + 1)));
    }
    if (k === "enter" && cur) {
      const d = a.domains.find((x) => x.id === cur.domain);
      if (d?.suggested && !d.judgement) return e.preventDefault(), void judge(d.id, d.suggested);
    }
  };
  return (
    <div className="kx-review-scroll" ref={root} tabIndex={0} onKeyDown={onKey} aria-label={`Assessment of ${a.study}`}>
      <div className="kx-review-assess">
        <header className="kx-review-assess-head">
          <h2 className="kx-clamp-2">{a.study}</h2>
          <p className="kx-review-muted">
            {tool.title} · <span title={tool.citation.reference}>{tool.citation.token}</span>
          </p>
        </header>
        {error ? <Banner action={<Btn small onClick={() => setError(undefined)}>Dismiss</Btn>}>{errorText(error)}</Banner> : null}
        {tool.itemsPending && <Banner tone="info">{tool.itemsPending}</Banner>}
        {tool.domains.map((d) => {
          const state = a.domains.find((x) => x.id === d.id);
          return (
            <section key={d.id} className="kx-review-domain" aria-label={d.label}>
              <SectionHeader title={`${d.short ? `${d.short}. ` : ""}${d.label}`} />
              {d.items
                .filter((i) => asked(i.ask, a.answers))
                .map((i) => {
                  const index = items.findIndex((x) => x.item.id === i.id);
                  return (
                    <div key={i.id} className="kx-review-question-item" data-focus={index === focus || undefined} onClick={() => setFocus(index)}>
                      <div className="kx-review-item-text">
                        <span className="kx-review-item-id">{i.id}</span>
                        <div>
                          <strong>{i.label}</strong>
                          {i.critical && <Capsule tone="amber">Critical</Capsule>}
                          {i.wording && (
                            <blockquote className="kx-review-official" title={`Official wording, ${tool.licence.attribution}`}>
                              {i.wording}
                            </blockquote>
                          )}
                        </div>
                      </div>
                      <div className="kx-review-answers" role="radiogroup" aria-label={i.label}>
                        {(tool.answers[i.answers] ?? []).map((c, n) => (
                          <button key={c.id} type="button" role="radio" aria-checked={a.answers[i.id] === c.id} onClick={() => void answer(i, a.answers[i.id] === c.id ? null : c.id)} title={`${c.label} (${n + 1})`}>
                            {c.id.length <= 3 ? c.id : c.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              {state && !tool.scored && <Judgement tool={tool} state={state} onJudge={judge} />}
              {state && tool.scored && <p className="kx-review-muted kx-review-gutter">{state.stars ?? 0} stars</p>}
            </section>
          );
        })}
        {!tool.scored && (
          <section className="kx-review-domain" aria-label="Overall">
            <SectionHeader title="Overall" />
            <Judgement tool={tool} state={a.overall} onJudge={judge} />
          </section>
        )}
        <p className="kx-review-attrib">
          {tool.licence.attribution}
          {tool.licence.wording === "labels" && (
            <>
              {" "}
              <a href={tool.url} target="_blank" rel="noreferrer" title="The official form, with its questions and guidance">
                Official wording
              </a>
            </>
          )}
        </p>
        <p className="kx-review-muted kx-review-gutter">
          <Kbd>1–9</Kbd> answer · <Kbd>J</Kbd>
          <Kbd>K</Kbd> move · <Kbd>↩</Kbd> take the suggestion · <Kbd>⌘↩</Kbd> next study
        </p>
      </div>
    </div>
  );
}

/** The suggestion, the judgement and, when they differ, the reason; support quotes under. */
function Judgement({ tool, state, onJudge }: { tool: RobTool; state: DomainState; onJudge: (domain: string, level: string | null, reason?: string, support?: string) => Promise<void> }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [reason, setReason] = useState(state.reason ?? "");
  const [support, setSupport] = useState(state.support ?? "");
  const suggested = tool.levels.find((l) => l.id === state.suggested);
  const chosen = draft ?? state.judgement;
  const differs = !!chosen && !!state.suggested && chosen !== state.suggested;
  const pick = (level: string) => {
    if (level === state.judgement) return void onJudge(state.id, null);
    if (state.suggested && level !== state.suggested && !reason.trim()) return setDraft(level);
    setDraft(null);
    void onJudge(state.id, level, level !== state.suggested ? reason : undefined, support || undefined).catch(() => {});
  };
  return (
    <div className="kx-review-judgement">
      <div className="kx-review-suggest">
        <span className="kx-review-muted">Suggested</span>
        {suggested ? <Capsule tone={levelTone(suggested)}>{suggested.label}</Capsule> : <span className="kx-review-muted">{state.open.length ? `answer ${state.open.length} more` : "–"}</span>}
        {state.why && <span className="kx-review-muted kx-truncate" title={state.why}>{state.why}</span>}
      </div>
      <div className="kx-review-levels" role="radiogroup" aria-label={`Judgement: ${state.label}`}>
        {tool.levels.map((l) => (
          <button key={l.id} type="button" role="radio" aria-checked={chosen === l.id} data-tone={levelTone(l)} onClick={() => pick(l.id)}>
            {l.label}
            {l.id === state.suggested && <span className="kx-review-suggested-mark" aria-label="suggested" />}
          </button>
        ))}
      </div>
      {(differs || state.reason) && (
        <label className="kx-review-field">
          <span>Reason for differing from the suggestion</span>
          <textarea
            className="kx-review-textarea"
            rows={2}
            value={reason}
            autoFocus={draft !== null}
            onChange={(e) => setReason(e.target.value)}
            onBlur={() => draft && reason.trim() && void onJudge(state.id, draft, reason, support || undefined).then(() => setDraft(null), () => {})}
          />
          {draft && !reason.trim() && <small className="kx-review-field-error">A judgement that differs from the suggestion needs a reason.</small>}
        </label>
      )}
      {state.id !== "overall" && (
        <label className="kx-review-field">
          <span>Support (quotes and page numbers)</span>
          <textarea className="kx-review-textarea" rows={2} value={support} onChange={(e) => setSupport(e.target.value)} onBlur={() => support !== (state.support ?? "") && state.judgement && void onJudge(state.id, state.judgement, state.reason ?? undefined, support).catch(() => {})} />
        </label>
      )}
    </div>
  );
}

function ReportSheet({ cx, toolId, onClose }: { cx: ReviewContext; toolId: string; onClose: () => void }) {
  const report = useLoad(() => cx.calls.robReport(cx.spec.id, toolId, true), [cx.calls, cx.spec.id, toolId]);
  return (
    <Sheet title="Risk-of-bias report" subtitle="Every judgement with its support and reasons." onClose={onClose} wide footer={<Btn primary onClick={() => (onClose(), cx.open({ kind: "outputs", output: { kind: "rob", toolId, as: "report" } }))}>Insert…</Btn>}>
      {report.error ? <LoadError error={report.error} retry={report.reload} /> : <div className="kx-review-html" dangerouslySetInnerHTML={{ __html: report.value?.html ?? "" }} />}
    </Sheet>
  );
}
