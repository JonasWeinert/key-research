// A systematic review's tab (review v2): its title, who this window acts as, the review's
// commands, and its stages: Overview, Searches, Records, Title & abstract, Full text,
// Extraction, Risk of bias, Analysis and Certainty. Sheets (protocol, settings, search import,
// outputs, a record's history, conflicts) hang from the window. Everything shown comes from the
// review's typed actions and its databases; every write goes back through them and reloads.
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { shellUi } from "../../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { bridge, type Invoke } from "../../../../apps/key-office/apps/key/src/renderer/library-api";
import { downloadText } from "../../../../apps/key-office/apps/key/src/renderer/shell-kit";
import { toast } from "../../../../apps/key-office/apps/key/src/renderer/item-actions";
import { Icon } from "../../../../apps/key-office/apps/key/src/renderer/icons";
import { actorFor, asFile, errorText, reviewCalls, saveActor, type Person, type Prisma, type ReviewCalls, type ReviewSpec } from "./model";
import { Btn, LoadError, MenuButton, Sheet, useLoad } from "./kit";
import { Overview } from "./home";
import { SearchesPanel } from "./searches";
import { RecordsPanel } from "./records";
import { ScreeningPanel } from "./screening";
import { ExtractionPanel } from "./extraction";
import { RobPanel } from "./rob";
import { AnalysisPanel } from "./analysis";
import { CertaintyPanel } from "./certainty";
import { ReviewSheets, type SheetRequest } from "./sheets";
import { Classic } from "./classic";
import { Segmented } from "./kit";
import "./review-v2.css";

export type StageId = "overview" | "searches" | "records" | "tiab" | "ft" | "extract" | "rob" | "analysis" | "certainty";
export const STAGES: { id: StageId; label: string; icon: Parameters<typeof Icon>[0]["name"] }[] = [
  { id: "overview", label: "Overview", icon: "home" },
  { id: "searches", label: "Searches", icon: "search" },
  { id: "records", label: "Records", icon: "table" },
  { id: "tiab", label: "Title & abstract", icon: "checklist" },
  { id: "ft", label: "Full text", icon: "filePdf" },
  { id: "extract", label: "Extraction", icon: "columns" },
  { id: "rob", label: "Risk of bias", icon: "warning" },
  { id: "analysis", label: "Analysis", icon: "activity" },
  { id: "certainty", label: "Certainty", icon: "star" },
];
const stageKey = (id: string) => `key.review.stage:${id}`;

// Each stage's views: its v2 panel ("main") and the full tool panels the review kept from v1.
const ClassicChecklist = lazy(() => import("../review-checklist").then((m) => ({ default: m.ChecklistPage })));
const ClassicSearchReport = lazy(() => import("../review-search-report").then((m) => ({ default: m.SearchReportPage })));
const ClassicConduct = lazy(() => import("../review-conduct").then((m) => ({ default: m.ConductPanel })));
const ClassicSetup = lazy(() => import("../review-setup").then((m) => ({ default: m.Setup })));
const ClassicSources = lazy(() => import("../review-sources").then((m) => ({ default: m.Sources })));
const ClassicChasing = lazy(() => import("../review-chasing").then((m) => ({ default: m.CitationSearching })));
const ClassicScreening = lazy(() => import("../review-screen").then((m) => ({ default: m.Screening })));
const ClassicExtraction = lazy(() => import("../review-extract").then((m) => ({ default: m.Extraction })));
const ClassicAnalysis = lazy(() => import("../review-analysis").then((m) => ({ default: m.AnalysisView })));
const ClassicRob = lazy(() => import("../review-rob").then((m) => ({ default: m.RiskOfBias })));
const ClassicCertainty = lazy(() => import("../review-grade").then((m) => ({ default: m.Certainty })));
export const VIEWS: Partial<Record<StageId, { id: string; label: string }[]>> = {
  overview: [{ id: "main", label: "Summary" }, { id: "checklist", label: "PRISMA checklist" }, { id: "report", label: "Search report" }, { id: "conduct", label: "Conduct" }, { id: "setup", label: "Setup" }],
  searches: [{ id: "main", label: "Searches" }, { id: "chase", label: "Citation searching" }],
  records: [{ id: "main", label: "Records" }, { id: "sources", label: "Imports and duplicates" }],
  tiab: [{ id: "main", label: "Queue" }, { id: "reader", label: "Reader" }],
  ft: [{ id: "main", label: "Queue" }, { id: "reader", label: "Reader" }],
  extract: [{ id: "main", label: "Forms" }, { id: "tools", label: "Reader and tools" }],
  rob: [{ id: "main", label: "Assess" }, { id: "assessors", label: "Assessors and tools" }],
  analysis: [{ id: "main", label: "Analysis" }, { id: "synthesis", label: "Synthesis tools" }],
  certainty: [{ id: "main", label: "Ratings" }, { id: "outcomes", label: "Outcomes" }],
};
function classicView(cx: ReviewContext, stage: StageId, view: string): ReactNode {
  const classicStage = ({ tiab: "ta", ft: "ft", extract: "extract", analysis: "analysis", certainty: "certainty", records: "sources", searches: "sources", overview: "overview", rob: "rob" } as const)[stage];
  const panel = (render: Parameters<typeof Classic>[0]["render"]) => (
    <Suspense fallback={<div className="kx-review-classic" aria-busy="true" />}>
      <Classic cx={cx} render={render} stage={classicStage} />
    </Suspense>
  );
  const onView = (v: string) => cx.setView("overview", v === "checklist" || v === "prisma" ? "checklist" : v === "search" ? "report" : "main");
  if (stage === "overview" && view === "checklist") return panel((p) => <ClassicChecklist {...p} onView={onView} />);
  if (stage === "overview" && view === "report") return panel((p) => <ClassicSearchReport {...p} onView={onView} />);
  if (stage === "overview" && view === "conduct") return panel((p) => <ClassicConduct {...p} />);
  if (stage === "overview" && view === "setup") return panel((p) => <ClassicSetup {...p} />);
  if (stage === "searches" && view === "chase") return panel((p) => <ClassicChasing {...p} />);
  if (stage === "records" && view === "sources") return panel((p) => <ClassicSources {...p} />);
  if ((stage === "tiab" || stage === "ft") && view === "reader") return panel((p) => <ClassicScreening {...p} stage={stage === "tiab" ? "ta" : "ft"} />);
  if (stage === "extract" && view === "tools") return panel((p) => <ClassicExtraction {...p} />);
  if (stage === "analysis" && view === "synthesis") return panel((p) => <ClassicAnalysis {...p} />);
  if (stage === "rob" && view === "assessors") return panel((p) => <ClassicRob {...p} />);
  if (stage === "certainty" && view === "outcomes") return panel((p) => <ClassicCertainty {...p} />);
  return null;
}

/** What every panel gets: the review, who acts, the calls and the window's ways to respond. */
export interface ReviewContext {
  calls: ReviewCalls;
  spec: ReviewSpec;
  prisma?: Prisma;
  actor: Person;
  isArbiter: boolean;
  workspaceId: string;
  invoke: Invoke;
  viewId: string;
  active: boolean;
  reload: () => void;
  go: (stage: StageId) => void;
  /** Shows one of a stage's views (`VIEWS`). */
  setView: (stage: StageId, view: string) => void;
  open: (sheet: SheetRequest) => void;
  notify: (text: string, undo?: () => void) => void;
  fail: (error: unknown) => void;
}

export function ReviewTab({ invoke, workspaceId, reviewId, viewId, active, calls: given, reveal, initialSheet, initialStage, initialView }: { invoke: Invoke; workspaceId: string; reviewId: string; viewId: string; active: boolean; calls?: ReviewCalls; reveal?: { recordId: string; stage?: string }; initialSheet?: SheetRequest; initialStage?: StageId; initialView?: string }) {
  const calls = useMemo(() => given ?? reviewCalls(workspaceId), [given, workspaceId]);
  const review = useLoad(() => Promise.all([calls.get(reviewId), calls.prisma(reviewId).catch(() => undefined)]), [calls, reviewId]);
  const [actorId, setActorId] = useState<string>();
  const [sheet, setSheet] = useState<SheetRequest | undefined>(() => initialSheet ?? (reveal ? { kind: "record", rowId: reveal.recordId } : undefined));
  const [stage, setStageState] = useState<StageId>(() => {
    if (initialStage) return initialStage;
    if (reveal) return reveal.stage === "ft" ? "ft" : "tiab";
    try {
      return (localStorage.getItem(stageKey(reviewId)) as StageId) || "overview";
    } catch {
      return "overview";
    }
  });
  const go = useCallback(
    (s: StageId) => {
      setStageState(s);
      try {
        localStorage.setItem(stageKey(reviewId), s);
      } catch {}
    },
    [reviewId],
  );
  const [views, setViews] = useState<Partial<Record<StageId, string>>>(() => (initialView ? { [initialStage ?? "overview"]: initialView } : {}));
  // Opened again at a stage or view (a link, the palette, a reveal): go there.
  useEffect(() => {
    if (!initialStage) return;
    go(initialStage);
    if (initialView) setViews((x) => ({ ...x, [initialStage]: initialView }));
  }, [initialStage, initialView, go]);
  useEffect(() => {
    if (!reveal) return;
    go(reveal.stage === "ft" ? "ft" : "tiab");
    setSheet({ kind: "record", rowId: reveal.recordId });
  }, [reveal?.recordId, reveal?.stage, go]);
  const [spec, prisma] = review.value ?? [];
  // Changes made elsewhere (another window, the agent, a database edit) reload the review.
  const { reload } = review;
  useEffect(() => {
    if (!spec) return;
    const ids = new Set([spec.databases.records, ...spec.databases.extraction, ...Object.values(spec.databases.rob), ...(spec.databases.grade ? [spec.databases.grade] : [])]);
    const offs = [
      bridge().on?.("database-changed", (v) => {
        const e = v as { workspaceId?: string; databaseId?: string } | undefined;
        if (e?.workspaceId === workspaceId && e.databaseId && ids.has(e.databaseId)) reload();
      }),
      bridge().on?.("review-changed", (v) => {
        const id = (v as { reviewId?: string } | undefined)?.reviewId;
        if (!id || id === reviewId) reload();
      }),
      // Opened at a record (a source page's review link, a reveal from main).
      bridge().on?.("review-reveal", (v) => {
        const r = v as { reviewId?: string; recordId?: string; stage?: string } | undefined;
        if (r?.reviewId !== reviewId) return;
        go(r.stage === "ft" ? "ft" : r.stage === "rob" ? "rob" : r.stage === "extract" ? "extract" : "tiab");
        if (r.recordId) setSheet({ kind: "record", rowId: r.recordId });
      }),
    ];
    return () => offs.forEach((off) => off?.());
  }, [spec?.id, spec?.databases, workspaceId, reviewId, reload, go]);
  useEffect(() => {
    if (spec?.title) void shellUi.title(viewId, spec.title, "checklist").catch(() => {});
  }, [spec?.title, viewId]);

  if (!spec)
    return (
      <div className="kx-review-page" aria-busy={review.loading || undefined}>
        {review.error ? (
          <div className="kx-review-pad">
            <LoadError error={review.error} retry={reload} />
          </div>
        ) : null}
      </div>
    );
  const actor = spec.team.find((p) => p.id === actorId) ?? actorFor(spec);
  const cx: ReviewContext = {
    calls,
    spec,
    prisma,
    actor,
    isArbiter: actor?.role === "lead" || actor?.role === "arbiter" || !!spec.protocol.settings?.anyReviewerResolves,
    workspaceId,
    invoke,
    viewId,
    active,
    reload,
    go,
    setView: (st, v) => (setViews((x) => ({ ...x, [st]: v })), go(st)),
    open: setSheet,
    notify: (text, undo) => toast(text, undo),
    fail: (e) => toast(errorText(e)),
  };
  const exportFile = (kind: string) =>
    calls
      .exportFile(spec.id, kind, actor?.id)
      .then((f) => downloadText(f.filename, f.content, f.mime))
      .catch(cx.fail);
  const download = (run: () => Promise<unknown>, name: string, mime?: string) =>
    run()
      .then((answer) => {
        const f = asFile(answer, name, mime);
        downloadText(f.filename, f.content, f.mime);
      })
      .catch(cx.fail);
  const slug = spec.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "review";
  const counts: Partial<Record<StageId, string>> = prisma
    ? {
        records: prisma.identified + prisma.identifiedOther ? (prisma.identified + prisma.identifiedOther - prisma.duplicates).toLocaleString() : undefined,
        tiab: prisma.pending ? prisma.pending.toLocaleString() : undefined,
        ft: prisma.sought - prisma.notRetrieved - prisma.assessed > 0 ? (prisma.sought - prisma.notRetrieved - prisma.assessed).toLocaleString() : undefined,
        extract: prisma.included ? prisma.included.toLocaleString() : undefined,
      }
    : {};
  let body: ReactNode = null;
  const view = views[stage] ?? "main";
  if (view !== "main") body = classicView(cx, stage, view);
  else if (stage === "overview") body = <Overview {...cx} />;
  else if (stage === "searches") body = <SearchesPanel {...cx} />;
  else if (stage === "records") body = <RecordsPanel {...cx} />;
  else if (stage === "tiab" || stage === "ft") body = <ScreeningPanel key={stage} {...cx} phase={stage} />;
  else if (stage === "extract") body = <ExtractionPanel {...cx} />;
  else if (stage === "rob") body = <RobPanel {...cx} />;
  else if (stage === "analysis") body = <AnalysisPanel {...cx} />;
  else if (stage === "certainty") body = <CertaintyPanel {...cx} />;
  return (
    <div className="kx-review-page" data-stage={stage}>
      <header className="kx-review-head">
        <span className="kx-review-head-icon">
          <Icon name="checklist" size={16} />
        </span>
        <h1 className="kx-truncate" onDoubleClick={() => setSheet({ kind: "rename" })} title={spec.title}>
          {spec.title}
        </h1>
        {(spec.archived || (spec as { extra?: { archived?: boolean } }).extra?.archived) && <span className="kx-review-capsule" data-tone="grey">Archived</span>}
        <span className="kx-review-spacer" />
        <label className="kx-review-actor" title="Decisions and judgements are recorded under this person. Add people in Review settings.">
          <span className="kx-review-actor-label">Working as</span>
          <select
            className="kx-review-select"
            value={actor?.id ?? ""}
            aria-label="Working as"
            onChange={(e) => {
              saveActor(spec.id, e.target.value);
              setActorId(e.target.value);
            }}
          >
            {spec.team.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.role !== "reviewer" ? ` (${p.role === "lead" ? "lead" : "arbiter"})` : ""}
              </option>
            ))}
          </select>
        </label>
        <Btn icon="share" onClick={() => setSheet({ kind: "outputs" })} title="Insert a figure, table or text from this review into a document">
          <span className="kx-review-hide-narrow">Insert…</span>
        </Btn>
        <MenuButton
          label="Review actions"
          items={[
            { label: "Protocol…", icon: "doc", run: () => setSheet({ kind: "protocol" }) },
            { label: "Review settings…", icon: "gear", run: () => setSheet({ kind: "settings" }) },
            { label: "Rename…", icon: "pen", run: () => setSheet({ kind: "rename" }) },
            null,
            { label: "Import records…", icon: "upload", run: () => setSheet({ kind: "import" }) },
            { label: "Import from Covidence or Rayyan…", icon: "upload", run: () => setSheet({ kind: "migrate" }) },
            null,
            { label: "Export review file…", icon: "download", run: () => void exportFile("review") },
            { label: "Export screening decisions (CSV)", icon: "table", run: () => void exportFile("screening") },
            { label: "Export audit trail (CSV)", icon: "clock", run: () => void exportFile("audit") },
            { label: "Save protocol as template…", icon: "copy", run: () => void exportFile("template") },
            null,
            { label: "PRISMA checklist…", icon: "checklist", run: () => cx.setView("overview", "checklist") },
            { label: "Export PRISMA checklist (Markdown)", icon: "fileMarkdown", run: () => void exportFile("prisma-checklist") },
            { label: "Export methods draft (Markdown)", icon: "doc", run: () => void exportFile("methods-draft") },
            { label: "Export protocol (PRISMA-P)", icon: "fileMarkdown", run: () => void exportFile("protocol") },
            { label: "Export search report (PRISMA-S)", icon: "fileMarkdown", run: () => void exportFile("search-report") },
            null,
            { label: "Export included studies (RIS)", icon: "download", run: () => void download(() => calls.studiesExport(spec.id, "ris"), `${slug}-studies.ris`, "application/x-research-info-systems") },
            { label: "Export included studies (BibTeX)", icon: "download", run: () => void download(() => calls.studiesExport(spec.id, "bibtex"), `${slug}-studies.bib`, "application/x-bibtex") },
            { label: "Export included studies (CSV)", icon: "table", run: () => void download(() => calls.studiesExport(spec.id, "csv"), `${slug}-studies.csv`, "text/csv") },
            { label: "Export for RevMan (.rm5)…", icon: "download", run: () => void download(() => calls.revman(spec.id), `${slug}.rm5`, "application/xml") },
            { label: "Export replication bundle…", icon: "disk", run: () => void download(() => calls.bundle(spec.id, actor?.id), `${slug}-bundle.json`, "application/json") },
            null,
            { label: spec.archived ? "Restore review" : "Archive review", icon: "disk", run: () => void calls.archive(spec.id, !spec.archived, actor.id).then(reload, cx.fail) },
            { label: "Delete review…", icon: "trash", danger: true, run: () => setSheet({ kind: "delete" }) },
          ]}
        />
      </header>
      <StageBar stage={stage} go={go} counts={counts}>
        {VIEWS[stage] && (
          <>
            <span className="kx-review-wide-only">
              <Segmented label="View" size="small" value={view} options={VIEWS[stage]!} onChange={(v) => setViews((x) => ({ ...x, [stage]: v }))} />
            </span>
            <select className="kx-review-select kx-review-narrow-only" aria-label="View" value={view} onChange={(e) => setViews((x) => ({ ...x, [stage]: e.target.value }))}>
              {VIEWS[stage]!.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </>
        )}
      </StageBar>
      <main className="kx-review-body" aria-label={STAGES.find((s) => s.id === stage)?.label}>
        {review.error ? <LoadError error={review.error} retry={reload} /> : null}
        {body}
      </main>
      {sheet && <ReviewSheets {...cx} sheet={sheet} close={() => setSheet(undefined)} />}
    </div>
  );
}

/** The stages: tabs where the pane is wide, one pop-up button where it is narrow. */
function StageBar({ stage, go, counts, children }: { stage: StageId; go: (s: StageId) => void; counts: Partial<Record<StageId, string>>; children?: ReactNode }) {
  const current = STAGES.find((s) => s.id === stage)!;
  return (
    <nav className="kx-review-stages" aria-label="Review stages">
      <div className="kx-review-stage-tabs" role="tablist" aria-label="Review stages">
        {STAGES.map((s) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            aria-selected={s.id === stage}
            onClick={() => go(s.id)}
            onKeyDown={(e) => {
              const i = STAGES.findIndex((x) => x.id === stage);
              if (e.key === "ArrowRight") go(STAGES[Math.min(STAGES.length - 1, i + 1)].id);
              if (e.key === "ArrowLeft") go(STAGES[Math.max(0, i - 1)].id);
            }}
            tabIndex={s.id === stage ? 0 : -1}
          >
            <span className="kx-truncate">{s.label}</span>
            {counts[s.id] && <span className="kx-review-tab-count">{counts[s.id]}</span>}
          </button>
        ))}
      </div>
      <div className="kx-review-stage-pop">
        <MenuButton
          label="Stage"
          icon={current.icon}
          items={STAGES.map((s) => ({ label: counts[s.id] ? `${s.label} · ${counts[s.id]}` : s.label, checked: s.id === stage, run: () => go(s.id) }))}
        >
          <span className="kx-truncate">{current.label}</span>
        </MenuButton>
      </div>
      <span className="kx-review-spacer" />
      <span className="kx-review-stage-views">{children}</span>
    </nav>
  );
}

/** The delete confirmation and the rename sheet live with the tab: they close it or retitle it. */
export function DeleteReviewSheet({ spec, calls, viewId, workspaceId, onClose }: { spec: ReviewSpec; calls: ReviewCalls; viewId: string; workspaceId: string; onClose: () => void }) {
  const [also, setAlso] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <Sheet
      title={`Delete “${spec.title}”?`}
      subtitle="This cannot be undone."
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Btn onClick={onClose}>Cancel</Btn>
          <Btn
            danger
            disabled={busy}
            onClick={() => {
              setBusy(true);
              calls
                .remove(spec.id)
                .then(async () => {
                  if (also) {
                    const ids = [spec.databases.records, ...spec.databases.extraction, ...Object.values(spec.databases.rob), ...(spec.databases.grade ? [spec.databases.grade] : [])];
                    await Promise.all(ids.map((databaseId) => bridge().action("database.delete", { workspaceId, databaseId }).catch(() => {})));
                  }
                  onClose();
                  void shellUi.closePane(viewId);
                })
                .catch((e) => (setError(errorText(e)), setBusy(false)));
            }}
          >
            Delete review
          </Btn>
        </>
      }
    >
      <p className="kx-review-prose">The review’s protocol, team, searches, analyses and outputs are deleted. Its databases (records, extraction and risk of bias) are your data and stay in the library unless you delete them too.</p>
      <label className="kx-review-check">
        <input type="checkbox" checked={also} onChange={(e) => setAlso(e.target.checked)} />
        <span>Also delete its {1 + spec.databases.extraction.length + Object.keys(spec.databases.rob).length + (spec.databases.grade ? 1 : 0)} databases</span>
      </label>
      {error && <p className="kx-review-field-error">{error}</p>}
    </Sheet>
  );
}
