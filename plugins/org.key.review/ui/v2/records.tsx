// Records: every record of the review, from the records database, by stage, with search and
// paging. A row opens the record sheet (its decisions and history). The full database (its
// Screening board, Conflicts, Overview and Included views, filters and columns) opens as an
// ordinary database tab.
import { useState } from "react";
import { shellUi } from "../../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { Icon } from "../../../../apps/key-office/apps/key/src/renderer/icons";
import type { ReviewContext } from "./ReviewTab";
import { Btn, Capsule, Empty, LoadError, Segmented, useLoad } from "./kit";
import { DECISION_LABEL, STAGE_LABEL, recordOf, type Decision, type Stage } from "./model";

type StageFilter = "all" | Stage;
const STAGE_FILTERS: { id: StageFilter; label: string }[] = [
    { id: "all", label: "All" },
    { id: "screening", label: "Screening" },
    { id: "fulltext", label: "Full text" },
    { id: "included", label: "Included" },
    { id: "excluded", label: "Excluded" },
    { id: "duplicate", label: "Duplicates" },
  ];
const STAGE_TONE: Record<Stage, "grey" | "green" | "red" | "accent" | "amber"> = { identified: "grey", duplicate: "grey", screening: "accent", fulltext: "amber", included: "green", excluded: "red" };

export const openDatabase = (workspaceId: string, databaseId: string, title: string, fromViewId?: string) =>
  shellUi.openContent({ section: "record", workspaceId, record: { id: databaseId, kind: "database", title, body: "", properties: {}, revision: 0 }, ...(fromViewId ? { placement: "beside", fromViewId } : {}) });

export function RecordsPanel(cx: ReviewContext) {
  const { calls, spec, actor } = cx;
  const [stage, setStage] = useState<StageFilter>("all");
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(200);
  const view = {
    viewer: actor.id,
    search: search.trim() || undefined,
    filter: stage === "all" ? { kind: "condition", column: "stage", op: "isNot", value: "duplicate" } : { kind: "condition", column: "stage", op: "is", value: stage },
    sorts: [{ column: "title" }],
  };
  const page = useLoad(() => calls.window(spec.databases.records, view, 0, limit), [calls, spec.databases.records, stage, search, limit, actor.id, cx.prisma]);
  const rows = page.value?.rows ?? [];
  const total = page.value?.total ?? 0;
  return (
    <div className="kx-review-column">
      <div className="kx-review-toolbar kx-review-wrap">
        <label className="kx-review-search">
          <Icon name="search" size={14} />
          <input type="search" placeholder="Search records" aria-label="Search records" value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
        <span className="kx-review-wide-only">
          <Segmented label="Stage" size="small" value={stage} onChange={setStage} options={STAGE_FILTERS} />
        </span>
        <select className="kx-review-select kx-review-narrow-only" aria-label="Stage" value={stage} onChange={(e) => setStage(e.target.value as StageFilter)}>
          {STAGE_FILTERS.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
        <span className="kx-review-spacer" />
        <Btn icon="database" onClick={() => void openDatabase(cx.workspaceId, spec.databases.records, `${spec.title} · Records`, cx.viewId).catch(cx.fail)} title="Open the records database: board, conflicts, filters and columns">
          <span className="kx-review-hide-narrow">Open database</span>
        </Btn>
        <Btn primary icon="upload" onClick={() => cx.open({ kind: "import" })}>
          Import…
        </Btn>
      </div>
      {page.error ? <LoadError error={page.error} retry={page.reload} /> : null}
      {page.value && !rows.length ? (
        <Empty icon="table" title={search || stage !== "all" ? "No records match" : "No records yet"} action={search || stage !== "all" ? <Btn onClick={() => (setSearch(""), setStage("all"))}>Clear filters</Btn> : <Btn onClick={() => cx.open({ kind: "import" })}>Import records</Btn>}>
          {search || stage !== "all" ? "Nothing in this stage matches the search." : "Import a search run, a file or library sources."}
        </Empty>
      ) : (
        <div className="kx-review-scroll">
          <table className="kx-review-table">
            <thead>
              <tr>
                <th>Record</th>
                <th data-col="year">Year</th>
                <th data-col="stage">Stage</th>
                <th data-col="decisions">Decisions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const rec = recordOf(r);
                const phase = rec.stage === "fulltext" || rec.ftFinal ? "ft" : "tiab";
                const entries = rec[phase].entries;
                return (
                  <tr key={r.id} tabIndex={0} onClick={() => cx.open({ kind: "record", rowId: r.id })} onKeyDown={(e) => e.key === "Enter" && cx.open({ kind: "record", rowId: r.id })}>
                    <td>
                      <span className="kx-review-cell-title kx-truncate">{rec.title}</span>
                      <span className="kx-review-cell-detail kx-truncate">{[rec.authors.split(";")[0], rec.venue].filter(Boolean).join(" · ")}</span>
                    </td>
                    <td data-col="year" className="kx-review-num">
                      {rec.year ?? ""}
                    </td>
                    <td data-col="stage">
                      <Capsule tone={STAGE_TONE[rec.stage]}>{STAGE_LABEL[rec.stage]}</Capsule>
                    </td>
                    <td data-col="decisions" className="kx-review-muted">
                      <span className="kx-truncate">
                        {Object.entries(entries)
                          .map(([p, d]) => `${spec.team.find((t) => t.id === p)?.name.split(" ")[0] ?? p}: ${DECISION_LABEL[d as Decision] ?? d}`)
                          .join(", ") || (rec[phase].hidden ? `${rec[phase].hidden} hidden` : "–")}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {total > rows.length && (
            <div className="kx-review-more">
              <Btn onClick={() => setLimit((l) => l + 200)}>Show {Math.min(200, total - rows.length).toLocaleString()} more</Btn>
              <span className="kx-review-muted kx-review-num">
                {rows.length.toLocaleString()} of {total.toLocaleString()}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
