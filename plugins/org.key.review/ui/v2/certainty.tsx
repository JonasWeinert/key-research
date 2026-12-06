// Certainty of the evidence (GRADE) per analysis, and the Summary of findings table. Key
// suggests a rating for each domain from the data (`review.grade`, analysis/grade.rs); a
// suggestion is never applied by itself. Every rating down needs a reason, which becomes the
// table's footnote. Ratings are stored with the review (`review.grade.save`).
import { useEffect, useMemo, useState } from "react";
import { List, ListRow, SectionHeader } from "../../../../apps/key-office/packages/design-system/src";
import type { ReviewContext } from "./ReviewTab";
import { Banner, Btn, Capsule, Empty, LoadError, Segmented, useLoad } from "./kit";
import { errorText, isPlanned, type AnalysisSpec, type GradeDomain, type GradeUp, type Rating } from "./model";

const DOWN: [GradeDomain, string, string][] = [
  ["riskOfBias", "Risk of bias", "Limitations in the included studies’ design or conduct."],
  ["inconsistency", "Inconsistency", "Unexplained differences between the studies’ results."],
  ["indirectness", "Indirectness", "Population, intervention or outcome differ from the question."],
  ["imprecision", "Imprecision", "Few events or participants, or a wide confidence interval."],
  ["publicationBias", "Publication bias", "Small-study effects or selective publication."],
];
const UP: [GradeUp, string, number][] = [
  ["largeEffect", "Large effect", 2],
  ["doseResponse", "Dose–response gradient", 1],
  ["confounding", "Plausible confounding would reduce the effect", 1],
];
const LEVEL_TONE = { high: "green", moderate: "green", low: "amber", veryLow: "red" } as const;
const blank = (a: AnalysisSpec): Rating => ({ outcome: a.label || a.id, design: "randomised", down: {}, up: {}, reasons: {} });

export function CertaintyPanel(cx: ReviewContext) {
  const { spec, calls } = cx;
  const stored = useLoad(() => calls.gradeList(spec.id).catch((e) => (isPlanned(e) ? [] : Promise.reject(e))), [calls, spec.id]);
  const [ratings, setRatings] = useState<Record<string, Rating>>({});
  useEffect(() => {
    // Ratings saved for an analysis carry its id (`rating.analysisId`); outcome ratings made in
    // the Outcomes view are listed there.
    const list = Array.isArray(stored.value) ? stored.value : ((stored.value as { outcomes?: unknown[] } | undefined)?.outcomes ?? []);
    const saved = (list as { analysisId?: string; rating?: Rating & { analysisId?: string } }[]).map((x) => [x.analysisId ?? x.rating?.analysisId, x.rating] as const).filter((x): x is readonly [string, Rating] => !!x[0] && !!x[1]);
    if (saved.length) setRatings((r) => ({ ...Object.fromEntries(saved), ...r }));
  }, [stored.value]);
  const [chosen, setChosen] = useState<string | undefined>(spec.analyses[0]?.id);
  const [view, setView] = useState<"rate" | "sof">("rate");
  const current = spec.analyses.find((a) => a.id === chosen) ?? spec.analyses[0];
  if (!spec.analyses.length)
    return (
      <Empty icon="certainty" title="No outcomes to rate yet" action={<Btn onClick={() => cx.go("analysis")}>Go to analysis</Btn>}>
        Each analysis is an outcome. Rate its certainty once it has been run.
      </Empty>
    );
  const rating = current ? (ratings[current.id] ?? blank(current)) : undefined;
  const all = spec.analyses.map((a) => [a.id, ratings[a.id] ?? blank(a)] as [string, Rating]);
  return (
    <div className="kx-review-column">
      <div className="kx-review-toolbar">
        <Segmented label="Show" value={view} onChange={setView} options={[{ id: "rate", label: "Ratings" }, { id: "sof", label: "Summary of findings" }]} />
        <span className="kx-review-spacer" />
        <Btn icon="share" onClick={() => cx.open({ kind: "outputs", output: { kind: "sof", ratings: all } })}>
          Insert table…
        </Btn>
      </div>
      {stored.error ? <LoadError error={stored.error} retry={stored.reload} /> : null}
      {view === "sof" ? (
        <SofPreview cx={cx} ratings={all} />
      ) : (
        <div className="kx-review-split" data-narrow-list>
          <section className="kx-review-queue" aria-label="Outcomes">
            <List role="listbox" aria-label="Outcomes">
              {spec.analyses.map((a) => (
                <ListRow key={a.id} role="option" aria-selected={a === current} selected={a === current} onClick={() => setChosen(a.id)}>
                  <span className="kx-truncate">{(ratings[a.id] ?? blank(a)).outcome}</span>
                </ListRow>
              ))}
            </List>
          </section>
          <section className="kx-review-reader" aria-label="Rating">
            {current && rating && <RatingForm key={current.id} cx={cx} analysis={current} rating={rating} onChange={(r) => setRatings((x) => ({ ...x, [current.id]: r }))} />}
          </section>
        </div>
      )}
    </div>
  );
}

function RatingForm({ cx, analysis, rating, onChange }: { cx: ReviewContext; analysis: AnalysisSpec; rating: Rating; onChange: (r: Rating) => void }) {
  const { calls, spec } = cx;
  const [highRisk, setHighRisk] = useState<string>("");
  const key = JSON.stringify(rating);
  const grade = useLoad(() => calls.grade(spec.id, analysis.id, rating, undefined, highRisk === "" ? undefined : Number(highRisk)), [calls, spec.id, analysis.id, key, highRisk]);
  const [saved, setSaved] = useState<string>();
  const set = (r: Rating) => onChange(r);
  const missing = DOWN.filter(([d]) => (rating.down[d] ?? 0) > 0 && !rating.reasons[d]?.trim());
  const suggestions = useMemo(() => Object.fromEntries((grade.value?.suggestions ?? []).map((s) => [s.domain, s])), [grade.value]);
  const c = grade.value?.certainty;
  return (
    <div className="kx-review-scroll">
      <div className="kx-review-assess">
        <header className="kx-review-assess-head">
          <input className="kx-review-title-input" aria-label="Outcome" value={rating.outcome} onChange={(e) => set({ ...rating, outcome: e.target.value })} />
          <div className="kx-review-suggest">
            <span className="kx-review-muted">Certainty</span>
            {c ? <Capsule tone={LEVEL_TONE[c.level]}>{c.label}</Capsule> : <span className="kx-review-muted">{missing.length ? "give a reason for each rating down" : "–"}</span>}
            {c && <span className="kx-review-muted">starts {c.start}, down {c.down}, up {c.up}</span>}
          </div>
        </header>
        {grade.error && !isPlanned(grade.error) ? <Banner>{errorText(grade.error)}</Banner> : null}
        <div className="kx-review-field">
          <span>Evidence from</span>
          <Segmented label="Evidence from" value={rating.design} onChange={(design) => set({ ...rating, design })} options={[{ id: "randomised", label: "Randomised trials" }, { id: "observational", label: "Observational studies" }]} />
        </div>
        <SectionHeader title="Rating down" />
        {DOWN.map(([d, label, help]) => {
          const s = suggestions[d];
          return (
            <div key={d} className="kx-review-grade-row">
              <div className="kx-review-grade-label">
                <strong>{label}</strong>
                <small>{help}</small>
                {s && (
                  <small className="kx-review-suggestion">
                    Key suggests {s.down ? "serious" : "not serious"}: {s.why}
                  </small>
                )}
              </div>
              <Segmented
                label={label}
                size="small"
                value={String(rating.down[d] ?? 0) as "0" | "1" | "2"}
                onChange={(v) => set({ ...rating, down: { ...rating.down, [d]: Number(v) as 0 | 1 | 2 } })}
                options={[
                  { id: "0", label: "Not serious" },
                  { id: "1", label: "Serious" },
                  { id: "2", label: "Very serious" },
                ]}
              />
              {(rating.down[d] ?? 0) > 0 && (
                <textarea className="kx-review-textarea" rows={2} aria-label={`Reason: ${label}`} placeholder="Why (the table’s footnote)" value={rating.reasons[d] ?? ""} onChange={(e) => set({ ...rating, reasons: { ...rating.reasons, [d]: e.target.value } })} />
              )}
              {d === "riskOfBias" && (
                <label className="kx-review-inline-field">
                  <span>Weight from studies at high risk</span>
                  <input className="kx-review-input" inputMode="decimal" aria-label="Percent of weight from studies at high risk" placeholder="%" value={highRisk} onChange={(e) => setHighRisk(e.target.value.replace(/[^\d.]/g, ""))} />
                </label>
              )}
            </div>
          );
        })}
        {rating.design === "observational" && (
          <>
            <SectionHeader title="Rating up" />
            {UP.map(([u, label, max]) => (
              <div key={u} className="kx-review-grade-row">
                <div className="kx-review-grade-label">
                  <strong>{label}</strong>
                </div>
                <Segmented
                  label={label}
                  size="small"
                  value={String(rating.up[u] ?? 0) as "0" | "1" | "2"}
                  onChange={(v) => set({ ...rating, up: { ...rating.up, [u]: Number(v) as 0 | 1 | 2 } })}
                  options={[{ id: "0", label: "No" }, { id: "1", label: "+1" }, ...(max > 1 ? [{ id: "2" as const, label: "+2" }] : [])]}
                />
              </div>
            ))}
          </>
        )}
        <div className="kx-review-toolbar">
          <span className="kx-review-muted">{saved}</span>
          <span className="kx-review-spacer" />
          <Btn primary disabled={missing.length > 0} onClick={() => void calls.gradeSave(spec.id, analysis.id, rating, cx.actor.id).then(() => setSaved("Saved with the review"), (e) => setSaved(errorText(e)))}>
            Save rating
          </Btn>
        </div>
      </div>
    </div>
  );
}

function SofPreview({ cx, ratings }: { cx: ReviewContext; ratings: [string, Rating][] }) {
  const key = JSON.stringify(ratings);
  const sof = useLoad(() => cx.calls.render(cx.spec.id, { kind: "sof", ratings }, "docx"), [cx.calls, cx.spec.id, key]);
  return (
    <div className="kx-review-scroll">
      <div className="kx-review-pad">{sof.error ? <LoadError error={sof.error} retry={sof.reload} /> : <div className="kx-review-html kx-review-doc" dangerouslySetInnerHTML={{ __html: sof.value?.html ?? "" }} />}</div>
    </div>
  );
}
