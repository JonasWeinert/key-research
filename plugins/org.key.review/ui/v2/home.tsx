// Review home: the question, what to do next, the counts, the PRISMA 2020 flow diagram from the
// records database (live) and the team. Figures are drawn by the engine (outputs/prisma.rs) and
// shown as the document will get them.
import { List, ListRow, SectionHeader } from "../../../../apps/key-office/packages/design-system/src";
import { Icon, type IconName } from "../../../../apps/key-office/apps/key/src/renderer/icons";
import type { ReviewContext, StageId } from "./ReviewTab";
import { Btn, Empty, LoadError, Stat, useLoad } from "./kit";
import { assessedAll, fullTextsWaiting, plural, screenedAll, type Prisma, type ReviewSpec } from "./model";

const PICO: [string, string][] = [
  ["population", "Population"],
  ["intervention", "Intervention"],
  ["comparator", "Comparator"],
  ["outcomes", "Outcomes"],
  ["designs", "Study designs"],
];
const ROLE: Record<string, string> = { lead: "Lead", reviewer: "Reviewer", arbiter: "Arbiter" };

type Step = { id: string; icon: IconName; title: string; detail: string; run: () => void; label: string };
/** What to do next, in the order of a review, from the spec and the counts. */
export function nextSteps(cx: Pick<ReviewContext, "spec" | "prisma" | "go" | "open">, conflicts = 0): Step[] {
  const { spec, prisma: p, go, open } = cx;
  const steps: Step[] = [];
  const to = (stage: StageId) => () => go(stage);
  if (!spec.protocol.question.trim() || !spec.protocol.eligibility.length)
    steps.push({ id: "protocol", icon: "protocol", title: "Write the protocol", detail: "The question, PICO and eligibility criteria. Exclusion criteria become the reasons offered at full text.", run: () => open({ kind: "protocol" }), label: "Open protocol" });
  if (!p || p.identified + p.identifiedOther === 0)
    steps.push({ id: "import", icon: "import", title: "Bring in records", detail: "Import a database search run, a file or sources from your library. Duplicates are folded as they arrive.", run: () => open({ kind: "import" }), label: "Import records" });
  if (conflicts) steps.push({ id: "conflicts", icon: "warning", title: `Resolve ${plural(conflicts, "conflict")}`, detail: "Reviewers disagree on these records. The arbiter or lead decides.", run: () => open({ kind: "conflicts" }), label: "Resolve" });
  if (p?.pending) steps.push({ id: "screen", icon: "screening", title: `Screen ${plural(p.pending, "record")}`, detail: "Title and abstract first, then the full texts of those that pass.", run: to("tiab"), label: "Start screening" });
  const ft = p ? fullTextsWaiting(p) : 0;
  if (ft > 0) steps.push({ id: "ft", icon: "fullText", title: `Assess ${plural(ft, "full text")}`, detail: "Find, attach or mark each report not retrieved, then decide with a reason.", run: to("ft"), label: "Open full text" });
  if (p?.included && !spec.databases.extraction.length)
    steps.push({ id: "extract", icon: "extraction", title: "Make an extraction form", detail: "A form is a database: each field is a column, each included study a row.", run: to("extract"), label: "Set up extraction" });
  if (p?.included && !Object.keys(spec.databases.rob).length)
    steps.push({ id: "rob", icon: "riskOfBias", title: "Choose a risk-of-bias tool", detail: "RoB 2, ROBINS-I, QUADAS-2, Newcastle–Ottawa or AMSTAR 2, with the official wording.", run: to("rob"), label: "Choose tool" });
  if (spec.databases.extraction.length && !spec.analyses.length)
    steps.push({ id: "analysis", icon: "activity", title: "Set up a meta-analysis", detail: "Map the extraction columns to an effect measure and run it in Key, R or Python.", run: to("analysis"), label: "Set up analysis" });
  return steps;
}

export function Overview(cx: ReviewContext) {
  const { spec, prisma, calls, actor, isArbiter } = cx;
  const conflicts = useLoad(() => (isArbiter ? calls.conflicts(spec.id, actor.id).then((r) => r.length) : Promise.resolve(0)), [calls, spec.id, actor.id, isArbiter, prisma]);
  const steps = nextSteps(cx, conflicts.value ?? 0);
  return (
    <div className="kx-review-scroll">
      <div className="kx-review-home">
        <section className="kx-review-home-main">
          <Question spec={spec} onEdit={() => cx.open({ kind: "protocol" })} />
          {prisma && <Counts prisma={prisma} go={cx.go} />}
          <SectionHeader title="Next steps" count={steps.length || undefined} />
          {steps.length ? (
            <List className="kx-review-steps" separators>
              {steps.map((s) => (
                <ListRow key={s.id} leading={<Icon name={s.icon} size={16} />} detail={s.detail} trailing={<Btn small onClick={s.run}>{s.label}</Btn>}>
                  {s.title}
                </ListRow>
              ))}
            </List>
          ) : (
            <p className="kx-review-muted kx-review-gutter">Nothing waiting. Insert the PRISMA diagram, tables and text into your manuscript from Insert….</p>
          )}
          <SectionHeader title="PRISMA 2020 flow diagram" actions={<Btn small quiet icon="share" onClick={() => cx.open({ kind: "outputs", output: { kind: "prisma" } })}>Insert…</Btn>} />
          <PrismaFigure cx={cx} />
        </section>
        <aside className="kx-review-home-side">
          <SectionHeader title="Team" count={spec.team.length} actions={<Btn small quiet onClick={() => cx.open({ kind: "settings" })}>Edit</Btn>} />
          <List density="compact">
            {spec.team.map((p) => (
              <ListRow key={p.id} leading={<span className="kx-review-avatar" aria-hidden="true">{initials(p.name)}</span>} trailing={<span className="kx-review-muted">{ROLE[p.role]}</span>} selected={false} data-current={p.id === actor.id || undefined}>
                {p.name}
                {p.id === actor.id ? <span className="kx-review-muted"> · you</span> : null}
              </ListRow>
            ))}
          </List>
          <SectionHeader title="Screening" />
          <dl className="kx-review-facts">
            <dt>Reviewers</dt>
            <dd>{spec.protocol.reviewersPerRecord} per record</dd>
            <dt>Blind</dt>
            <dd title={spec.protocol.blind ? "Reviewers see only their own decisions until a conflict is resolved" : undefined}>{spec.protocol.blind ? "Yes" : "No"}</dd>
            <dt>Review type</dt>
            <dd>{spec.protocol.kind[0]?.toUpperCase() + spec.protocol.kind.slice(1)}</dd>
            {spec.protocol.registration && (
              <>
                <dt>Registration</dt>
                <dd className="kx-truncate">{spec.protocol.registration}</dd>
              </>
            )}
          </dl>
          <SectionHeader title="Searches" count={spec.searches.length} actions={<Btn small quiet onClick={() => cx.go("searches")}>Show</Btn>} />
          {spec.searches.length ? (
            <List density="compact">
              {spec.searches.slice(-4).map((s) => (
                <ListRow key={s.id} leading={<Icon name={s.kind === "library" ? "books" : s.kind === "citations" ? "citationSearch" : s.kind === "register" ? "register" : "databaseSearch"} size={16} />} trailing={<span className="kx-review-num">{s.added.toLocaleString()}</span>}>
                  <span className="kx-truncate">{s.label}</span>
                </ListRow>
              ))}
            </List>
          ) : (
            <p className="kx-review-muted kx-review-gutter">No searches yet.</p>
          )}
        </aside>
      </div>
    </div>
  );
}

function Question({ spec, onEdit }: { spec: ReviewSpec; onEdit: () => void }) {
  const parts = PICO.filter(([k]) => spec.protocol.pico[k]?.trim());
  if (!spec.protocol.question.trim() && !parts.length)
    return (
      <Empty icon="protocol" title="No review question yet" action={<Btn onClick={onEdit}>Write the protocol</Btn>}>
        The question and PICO frame the searches and the eligibility criteria.
      </Empty>
    );
  return (
    <div className="kx-review-question">
      <p className="kx-review-question-text">{spec.protocol.question || "No question written yet."}</p>
      {parts.length > 0 && (
        <dl className="kx-review-pico">
          {parts.map(([k, label]) => (
            <div key={k}>
              <dt>{label}</dt>
              <dd className="kx-clamp-2">{spec.protocol.pico[k]}</dd>
            </div>
          ))}
        </dl>
      )}
      <button type="button" className="kx-review-link" onClick={onEdit}>
        Edit protocol
      </button>
    </div>
  );
}

function Counts({ prisma: p, go }: { prisma: Prisma; go: (s: StageId) => void }) {
  return (
    <div className="kx-review-stats">
      <Stat label="Identified" value={p.identified + p.identifiedOther} onClick={() => go("records")} />
      <Stat label="Duplicates removed" value={p.duplicates} onClick={() => go("records")} />
      <Stat label="Screened" value={screenedAll(p)} onClick={() => go("tiab")} />
      <Stat label="Waiting" value={p.pending} tone={p.pending ? "accent" : undefined} onClick={() => go("tiab")} />
      <Stat label="Full texts assessed" value={assessedAll(p)} onClick={() => go("ft")} />
      <Stat label="Included" value={p.included} onClick={() => go("extract")} />
    </div>
  );
}

/** The live PRISMA diagram as SVG, as a document will get it. */
export function PrismaFigure({ cx }: { cx: ReviewContext }) {
  const { calls, spec, prisma } = cx;
  const fig = useLoad(() => calls.render(spec.id, { kind: "prisma", format: "svg" }), [calls, spec.id, prisma]);
  if (fig.error) return <LoadError error={fig.error} retry={fig.reload} />;
  const svg = fig.value?.figure?.svg;
  return (
    <figure className="kx-review-figure" aria-busy={fig.loading || undefined} aria-label={fig.value?.figure?.alt ?? "PRISMA 2020 flow diagram"}>
      {svg ? <div className="kx-review-figure-art" dangerouslySetInnerHTML={{ __html: svg }} /> : <div className="kx-review-figure-art kx-review-skeleton" />}
    </figure>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");
