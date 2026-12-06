// Analysis: a meta-analysis is an effect mapping over an extraction database and the model's
// options (`review.analysis.save`), run by Key's engine, the person's R (renv, metafor) or their
// Python (uv, PyMARE), all three returning one result shape. R and Python never install
// anything without asking: `review.runtime.prepare` answers the plan, the sheet shows it, and
// only "Install" runs it. A run streams its log (`review.analysis.poll`); results show the
// pooled estimate, heterogeneity, the studies, the forest and funnel plots and the project
// folder the scripts live in.
import { useEffect, useRef, useState } from "react";
import { List, ListRow, SectionHeader } from "../../../../apps/key-office/packages/design-system/src";
import { shellUi } from "../../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { bridge } from "../../../../apps/key-office/apps/key/src/renderer/library-api";
import { Icon } from "../../../../apps/key-office/apps/key/src/renderer/icons";
import type { ReviewContext } from "./ReviewTab";
import { Banner, Btn, Capsule, Empty, LoadError, Segmented, Sheet, Stat, useLoad } from "./kit";
import { errorText, num, onScale, pValue, type AnalysisResult, type AnalysisSpec, type ModelOptions, type Plan, type Runner } from "./model";
import { useDatabaseTitles } from "./extraction";

export const RUNNERS: { id: Runner; label: string }[] = [
  { id: "key", label: "Key" },
  { id: "r", label: "R" },
  { id: "python", label: "Python" },
];
const MEASURES: { id: string; label: string; roles: string[] }[] = [
  { id: "RR", label: "Risk ratio", roles: ["e1", "n1", "e2", "n2"] },
  { id: "OR", label: "Odds ratio", roles: ["e1", "n1", "e2", "n2"] },
  { id: "RD", label: "Risk difference", roles: ["e1", "n1", "e2", "n2"] },
  { id: "MD", label: "Mean difference", roles: ["m1", "sd1", "n1", "m2", "sd2", "n2"] },
  { id: "SMD", label: "Standardised mean difference (Hedges’ g)", roles: ["m1", "sd1", "n1", "m2", "sd2", "n2"] },
  { id: "COR", label: "Correlation", roles: ["r", "n1"] },
  { id: "ZCOR", label: "Fisher’s z", roles: ["r", "n1"] },
  { id: "PLO", label: "Proportion (logit)", roles: ["e1", "n1"] },
  { id: "HR", label: "Hazard ratio (estimate and CI)", roles: ["estimate", "lower", "upper"] },
  { id: "GEN", label: "Generic (estimate and SE)", roles: ["estimate", "se"] },
];
const ROLE_LABEL: Record<string, string> = {
  e1: "Events, intervention",
  n1: "Total, intervention",
  e2: "Events, control",
  n2: "Total, control",
  m1: "Mean, intervention",
  sd1: "SD, intervention",
  m2: "Mean, control",
  sd2: "SD, control",
  r: "Correlation",
  estimate: "Estimate",
  se: "Standard error",
  lower: "Lower CI",
  upper: "Upper CI",
};

export function AnalysisPanel(cx: ReviewContext) {
  const { spec } = cx;
  const [chosen, setChosen] = useState<string | undefined>(spec.analyses[0]?.id);
  const [editing, setEditing] = useState<AnalysisSpec | "new">();
  const current = spec.analyses.find((a) => a.id === chosen) ?? spec.analyses[0];
  if (!spec.databases.extraction.length)
    return (
      <Empty icon="activity" title="Extract the data first" action={<Btn onClick={() => cx.go("extract")}>Go to extraction</Btn>}>
        An analysis reads its effect data from an extraction form’s columns.
      </Empty>
    );
  return (
    <div className="kx-review-split" data-narrow-list>
      <section className="kx-review-queue" aria-label="Analyses">
        <div className="kx-review-toolbar">
          <SectionHeader title="Analyses" count={spec.analyses.length} />
          <span className="kx-review-spacer" />
          <button type="button" className="kx-review-icon" aria-label="New analysis" title="New analysis…" onClick={() => setEditing("new")}>
            <Icon name="plus" size={16} />
          </button>
        </div>
        <List role="listbox" aria-label="Analyses">
          {spec.analyses.map((a) => (
            <ListRow key={a.id} role="option" aria-selected={a === current} selected={a === current} onClick={() => setChosen(a.id)} detail={`${a.options.measure} · ${a.options.method.toUpperCase()}`}>
              <span className="kx-truncate">{a.label || a.id}</span>
            </ListRow>
          ))}
        </List>
      </section>
      <section className="kx-review-reader" aria-label="Analysis">
        {current ? (
          <AnalysisView key={current.id} cx={cx} analysis={current} onEdit={() => setEditing(current)} />
        ) : (
          <Empty icon="activity" title="No analysis yet" action={<Btn primary onClick={() => setEditing("new")}>New analysis…</Btn>}>
            Map the extraction columns to an effect measure, then run it in Key, R or Python.
          </Empty>
        )}
      </section>
      {editing && <AnalysisSheet cx={cx} analysis={editing === "new" ? undefined : editing} onClose={() => setEditing(undefined)} onSaved={setChosen} />}
    </div>
  );
}

function AnalysisView({ cx, analysis, onEdit }: { cx: ReviewContext; analysis: AnalysisSpec; onEdit: () => void }) {
  const { calls, spec } = cx;
  const [runner, setRunner] = useState<Runner>("key");
  const runtime = useLoad(() => (runner === "key" ? Promise.resolve(undefined) : calls.detectRuntime(runner)), [calls, runner]);
  const [result, setResult] = useState<AnalysisResult>();
  const [log, setLog] = useState("");
  const [job, setJob] = useState<string>();
  const [error, setError] = useState<unknown>();
  const [plan, setPlan] = useState<{ plan: Plan; folder: string }>();
  const logRef = useRef<HTMLPreElement>(null);
  useEffect(() => {
    setResult(undefined);
    setLog("");
    void calls.analysisResult(spec.id, analysis.id, runner).then(setResult, () => {});
  }, [calls, spec.id, analysis.id, runner]);
  // A job streams its output until it is done.
  useEffect(() => {
    if (!job) return;
    let live = true;
    const tick = async () => {
      try {
        const p = await calls.pollJob(job);
        if (!live) return;
        if (p.output) setLog((l) => l + p.output);
        if (p.done) {
          setJob(undefined);
          if (!p.ok) setError(Error(p.error ?? "The run failed. The log says why."));
          if (p.result) setResult(p.result);
          else void runtime.reload();
          return;
        }
        setTimeout(tick, 600);
      } catch (e) {
        if (live) (setError(e), setJob(undefined));
      }
    };
    void tick();
    return () => {
      live = false;
    };
  }, [job, calls, runtime]);
  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [log]);
  const run = () => {
    setError(undefined);
    setLog("");
    calls.runAnalysis(spec.id, analysis.id, runner).then((r) => (r.result ? setResult(r.result) : r.jobId && setJob(r.jobId)), setError);
  };
  const prepare = () => calls.prepareRuntime(spec.id, analysis.id, runner, false).then((p) => (p.prepared ? run() : setPlan({ plan: p.plan, folder: p.folder })), setError);
  const openFolder = () =>
    calls
      .exportAnalysis(spec.id, analysis.id, runner === "key" ? "r" : runner, false)
      .then((r) => shellUi.revealPath(r.folder))
      .catch(cx.fail);
  const rt = runtime.value;
  const missing = runner !== "key" && rt && !rt.found;
  return (
    <div className="kx-review-scroll">
      <div className="kx-review-analysis">
        <div className="kx-review-toolbar kx-review-wrap">
          <h2 className="kx-review-toolbar-title kx-truncate">{analysis.label || analysis.id}</h2>
          <Btn small quiet onClick={onEdit}>
            Edit…
          </Btn>
          <span className="kx-review-spacer" />
          <Segmented label="Run with" value={runner} onChange={setRunner} options={RUNNERS} />
          <Btn quiet icon="reveal" onClick={openFolder} title="Write the R and Python project (data, scripts, lock files) and show its folder">
            <span className="kx-review-hide-narrow">Open folder</span>
          </Btn>
          {job ? (
            <Btn onClick={() => void calls.cancelJob(job).then(() => setJob(undefined), cx.fail)}>Cancel</Btn>
          ) : (
            <Btn primary icon="play" disabled={!!missing} onClick={() => void (runner === "key" ? run() : prepare())}>
              Run
            </Btn>
          )}
        </div>
        {runner !== "key" && <RuntimeStatus runner={runner} runtime={runtime} />}
        {error ? <Banner action={<Btn small onClick={() => setError(undefined)}>Dismiss</Btn>}>{errorText(error)}</Banner> : null}
        {(job || log) && (
          <section aria-label="Run log">
            <SectionHeader title={job ? "Running…" : "Log"} />
            <pre ref={logRef} className="kx-review-log" aria-live="polite">
              {log || "Starting…"}
            </pre>
          </section>
        )}
        {result ? <Results cx={cx} analysis={analysis} result={result} runner={runner} /> : !job && <p className="kx-review-muted kx-review-gutter">Not run yet with {RUNNERS.find((r) => r.id === runner)?.label}.</p>}
      </div>
      {plan && (
        <InstallSheet
          runner={runner}
          plan={plan.plan}
          folder={plan.folder}
          onClose={() => setPlan(undefined)}
          onInstall={() =>
            calls.prepareRuntime(spec.id, analysis.id, runner, true).then((p) => {
              setPlan(undefined);
              setLog("");
              if (p.jobId) setJob(p.jobId);
            }, setError)
          }
        />
      )}
    </div>
  );
}

function RuntimeStatus({ runner, runtime }: { runner: Runner; runtime: ReturnType<typeof useLoad<import("./model").Runtime | undefined>> }) {
  const rt = runtime.value;
  const name = runner === "r" ? "R" : "Python";
  if (runtime.error) return <LoadError error={runtime.error} retry={runtime.reload} />;
  if (!rt) return <p className="kx-review-muted kx-review-gutter">Looking for {name}…</p>;
  if (!rt.found)
    return (
      <Banner tone="warning" action={<Btn small onClick={runtime.reload}>Check again</Btn>}>
        {name} was not found on this Mac. {runner === "r" ? "Install R from CRAN" : "Install uv or Python 3"}, then check again. Key does not install {name} itself.
      </Banner>
    );
  return (
    <div className="kx-review-runtime">
      <Capsule tone="green">{name} {rt.version}</Capsule>
      <span className="kx-review-muted kx-truncate">
        {rt.program}
        {rt.manager ? ` · ${rt.manager}` : ""}
        {rt.packages.length ? ` · ${rt.packages.map((p) => `${p.name}${p.version ? ` ${p.version}` : " (not installed)"}`).join(", ")}` : ""}
      </span>
    </div>
  );
}

/** Never silent: what would be installed into the project, and only then the install. */
function InstallSheet({ runner, plan, folder, onClose, onInstall }: { runner: Runner; plan: Plan; folder: string; onClose: () => void; onInstall: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const name = runner === "r" ? "R" : "Python";
  return (
    <Sheet
      title={`Prepare the ${name} project?`}
      subtitle="Packages go into this review’s project folder only, never into your own library."
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Btn onClick={onClose}>Cancel</Btn>
          <Btn primary disabled={busy} onClick={() => (setBusy(true), void onInstall().finally(() => setBusy(false)))}>
            {plan.install.length ? "Install and run" : "Run"}
          </Btn>
        </>
      }
    >
      {plan.install.length > 0 && (
        <>
          <SectionHeader title="To install" count={plan.install.length} />
          <ul className="kx-review-plain-list">
            {plan.install.map((p) => (
              <li key={p}>
                <code>{p}</code>
              </li>
            ))}
          </ul>
        </>
      )}
      <SectionHeader title="Steps" />
      <ol className="kx-review-plain-list">
        {plan.steps.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
      <dl className="kx-review-facts">
        <dt>Project folder</dt>
        <dd className="kx-truncate" title={folder}>
          {folder}
        </dd>
        <dt>Network</dt>
        <dd>{plan.network ? "Needed to download the packages; the run itself stays offline." : "Not needed."}</dd>
      </dl>
    </Sheet>
  );
}

function Results({ cx, analysis, result: r, runner }: { cx: ReviewContext; analysis: AnalysisSpec; result: AnalysisResult; runner: Runner }) {
  const scale = (x: number) => num(onScale(x, r.transform));
  const pct = Math.round(r.level * 100);
  const h = r.heterogeneity;
  return (
    <>
      <div className="kx-review-stats">
        <Stat label={`${r.measureLabel || r.measure} (${pct}% CI ${scale(r.pooled.ciLow)} to ${scale(r.pooled.ciHigh)})`} value={scale(r.pooled.estimate)} tone="accent" />
        <Stat label="Studies" value={r.pooled.k} />
        <Stat label="I²" value={`${num(h.i2, 0)}%`} />
        <Stat label="τ²" value={num(h.tau2, 3)} />
        <Stat label={`p for the effect`} value={pValue(r.pooled.p)} />
      </div>
      <p className="kx-review-muted kx-review-gutter">
        {r.engine} · {r.method.toUpperCase()}
        {r.hartungKnapp ? " with Hartung–Knapp" : ""} · Q = {num(h.q)} (df {h.df}, p {pValue(h.pQ)})
        {r.pooled.piLow != null ? ` · prediction interval ${scale(r.pooled.piLow)} to ${scale(r.pooled.piHigh!)}` : ""}
        {r.egger ? ` · Egger’s test p ${pValue(r.egger.p)}` : ""}
        {r.scriptHash ? ` · script ${r.scriptHash.slice(0, 8)}` : ""}
      </p>
      {r.warnings.map((w) => (
        <Banner key={w} tone="warning">
          {w}
        </Banner>
      ))}
      <Figure cx={cx} title="Forest plot" output={{ kind: "forest", analysisId: analysis.id, runner }} />
      <Figure cx={cx} title="Funnel plot" output={{ kind: "funnel", analysisId: analysis.id, runner }} />
      <SectionHeader title="Studies" count={r.studies.length} />
      <table className="kx-review-table" data-static>
        <thead>
          <tr>
            <th>Study</th>
            <th className="kx-review-num">Effect</th>
            <th className="kx-review-num" data-col="ci">
              {pct}% CI
            </th>
            <th className="kx-review-num">Weight</th>
          </tr>
        </thead>
        <tbody>
          {r.studies.map((s) => (
            <tr key={s.id}>
              <td>
                <span className="kx-truncate">{s.label}</span>
              </td>
              <td className="kx-review-num">{scale(s.yi)}</td>
              <td className="kx-review-num" data-col="ci">
                {scale(s.ciLow)} to {scale(s.ciHigh)}
              </td>
              <td className="kx-review-num">{num(s.weight, 1)}%</td>
            </tr>
          ))}
        </tbody>
      </table>
      {r.skipped.length > 0 && <Banner tone="info">Left out: {r.skipped.map(([s, why]) => `${s} (${why})`).join("; ")}</Banner>}
      {r.subgroups.length > 0 && (
        <>
          <SectionHeader title="Subgroups" count={r.subgroups.length} />
          <table className="kx-review-table" data-static>
            <tbody>
              {r.subgroups.map((g) => (
                <tr key={g.name}>
                  <td>{g.name}</td>
                  <td className="kx-review-num">{scale(g.pooled.estimate)}</td>
                  <td className="kx-review-num">
                    {scale(g.pooled.ciLow)} to {scale(g.pooled.ciHigh)}
                  </td>
                  <td className="kx-review-num">I² {num(g.heterogeneity.i2, 0)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
          {r.subgroupTest && <p className="kx-review-muted kx-review-gutter">Test for subgroup differences: Q = {num(r.subgroupTest.statistic)}, df {r.subgroupTest.df}, p {pValue(r.subgroupTest.p)}</p>}
        </>
      )}
      {r.leaveOneOut.length > 0 && (
        <>
          <SectionHeader title="Leave one out" />
          <table className="kx-review-table" data-static>
            <tbody>
              {r.leaveOneOut.map((l) => (
                <tr key={l.id}>
                  <td>
                    <span className="kx-truncate">Without {l.label}</span>
                  </td>
                  <td className="kx-review-num">{scale(l.estimate)}</td>
                  <td className="kx-review-num">
                    {scale(l.ciLow)} to {scale(l.ciHigh)}
                  </td>
                  <td className="kx-review-num">I² {num(l.i2, 0)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}

/** A figure from the engine, as SVG, with Insert…. */
export function Figure({ cx, title, output }: { cx: ReviewContext; title: string; output: Record<string, unknown> & { kind: string } }) {
  const key = JSON.stringify(output);
  const fig = useLoad(() => cx.calls.render(cx.spec.id, { ...output, format: "svg" }), [cx.calls, cx.spec.id, key]);
  return (
    <section aria-label={title}>
      <SectionHeader title={title} actions={<Btn small quiet icon="share" onClick={() => cx.open({ kind: "outputs", output })}>Insert…</Btn>} />
      {fig.error ? (
        <LoadError error={fig.error} retry={fig.reload} />
      ) : (
        <figure className="kx-review-figure" aria-label={fig.value?.figure?.alt ?? title}>
          {fig.value?.figure?.svg ? <div className="kx-review-figure-art" dangerouslySetInnerHTML={{ __html: fig.value.figure.svg }} /> : <div className="kx-review-figure-art kx-review-skeleton" />}
        </figure>
      )}
    </section>
  );
}

/** A new analysis or its edit: the extraction form, the measure, the columns, the model. */
function AnalysisSheet({ cx, analysis, onClose, onSaved }: { cx: ReviewContext; analysis?: AnalysisSpec; onClose: () => void; onSaved: (id: string) => void }) {
  const { spec, calls } = cx;
  const titles = useDatabaseTitles(cx, spec.databases.extraction);
  const [label, setLabel] = useState(analysis?.label ?? "");
  const [database, setDatabase] = useState(analysis?.database ?? spec.databases.extraction[0]);
  const [options, setOptions] = useState<ModelOptions>(analysis?.options ?? { measure: "RR", method: "reml", hartungKnapp: false, level: 0.95 });
  const [columns, setColumns] = useState<Partial<Record<string, string>>>(analysis?.mapping.columns ?? {});
  const [subgroup, setSubgroup] = useState<string | null>(analysis?.mapping.subgroup ?? null);
  const [error, setError] = useState("");
  const schema = useLoad(() => bridge().action<{ schema: { columns: { id: string; name: string; type: string }[] } }>("database.open", { workspaceId: cx.workspaceId, databaseId: database }), [cx.workspaceId, database]);
  const cols = schema.value?.schema.columns ?? [];
  const measure = MEASURES.find((m) => m.id === options.measure) ?? MEASURES[0];
  // Columns named after a role (e1, n1 …) are matched by themselves.
  useEffect(() => {
    if (!cols.length) return;
    setColumns((c) => {
      const next = { ...c };
      for (const role of measure.roles) if (!next[role]) next[role] = cols.find((x) => x.id === role || x.name.toLowerCase() === ROLE_LABEL[role]?.toLowerCase())?.id;
      return next;
    });
  }, [cols.length, measure.id]);
  const save = () =>
    calls
      .saveAnalysis(spec.id, { id: analysis?.id, label: label.trim() || measure.label, database, options, mapping: { columns: Object.fromEntries(measure.roles.map((r) => [r, columns[r]])), ratio: false, subgroup, filter: null } })
      .then((list) => {
        onSaved(list.find((a) => a.label === (label.trim() || measure.label))?.id ?? list.at(-1)!.id);
        cx.reload();
        onClose();
      })
      .catch((e) => setError(errorText(e)));
  const numeric = cols.filter((c) => c.type === "number" || c.type === "formula");
  return (
    <Sheet
      title={analysis ? "Edit analysis" : "New analysis"}
      subtitle="Which columns hold the effect data, and the model."
      onClose={onClose}
      footer={
        <>
          <Btn onClick={onClose}>Cancel</Btn>
          <Btn primary disabled={measure.roles.some((r) => !columns[r])} onClick={() => void save()}>
            Save
          </Btn>
        </>
      }
    >
      <div className="kx-review-form">
        <label className="kx-review-field">
          <span>Name</span>
          <input className="kx-review-input" autoFocus placeholder={measure.label} value={label} onChange={(e) => setLabel(e.target.value)} />
        </label>
        <label className="kx-review-field">
          <span>Extraction form</span>
          <select className="kx-review-select" value={database} onChange={(e) => setDatabase(e.target.value)}>
            {spec.databases.extraction.map((id) => (
              <option key={id} value={id}>
                {titles.value?.[id] ?? id}
              </option>
            ))}
          </select>
        </label>
        <label className="kx-review-field">
          <span>Effect measure</span>
          <select className="kx-review-select" value={options.measure} onChange={(e) => setOptions((o) => ({ ...o, measure: e.target.value }))}>
            {MEASURES.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="kx-review-grid-fields">
          <legend>Columns</legend>
          {measure.roles.map((role) => (
            <label key={role} className="kx-review-field">
              <span>{ROLE_LABEL[role] ?? role}</span>
              <select className="kx-review-select" value={columns[role] ?? ""} onChange={(e) => setColumns((c) => ({ ...c, [role]: e.target.value || undefined }))}>
                <option value="">Choose a column</option>
                {(numeric.length ? numeric : cols).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <label className="kx-review-field">
            <span>Subgroups by</span>
            <select className="kx-review-select" value={subgroup ?? ""} onChange={(e) => setSubgroup(e.target.value || null)}>
              <option value="">None</option>
              {cols.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        </fieldset>
        <div className="kx-review-field">
          <span>Model</span>
          <Segmented
            label="Model"
            value={options.method}
            onChange={(method) => setOptions((o) => ({ ...o, method }))}
            options={[
              { id: "reml", label: "Random effects (REML)" },
              { id: "dl", label: "Random (DL)" },
              { id: "fe", label: "Fixed effect" },
            ]}
          />
        </div>
        <label className="kx-review-check">
          <input type="checkbox" checked={options.hartungKnapp} disabled={options.method === "fe"} onChange={(e) => setOptions((o) => ({ ...o, hartungKnapp: e.target.checked }))} />
          <span>Hartung–Knapp adjustment</span>
        </label>
        <label className="kx-review-field">
          <span>Confidence level</span>
          <select className="kx-review-select" value={options.level} onChange={(e) => setOptions((o) => ({ ...o, level: Number(e.target.value) }))}>
            <option value={0.9}>90%</option>
            <option value={0.95}>95%</option>
            <option value={0.99}>99%</option>
          </select>
        </label>
        {schema.error ? <LoadError error={schema.error} /> : null}
        {error && <p className="kx-review-field-error">{error}</p>}
      </div>
    </Sheet>
  );
}
