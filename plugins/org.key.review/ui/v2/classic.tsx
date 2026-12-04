// The review's full tool panels inside the v2 tab: the reader with marks, the in-pane browser,
// link sync and the not-retrieved sheet (screening's Reader), citation searching, imports and
// the duplicates queue, extraction's reader with pick-from-text, AI extract, pilots, contacts
// and conversions, advanced synthesis, GRADE outcomes, the setup pages (protocol document,
// versions, keywords, forms editor, splits) and reporting (PRISMA checklist, search report,
// conduct, AI use). They run on the engine's ported actions (review-actions.ts) and get the
// review's summary as the person sees it.
import { useCallback, useMemo, type ReactNode } from "react";
import type { StageProps, StageId as ClassicStage } from "../ReviewPage";
import { reviewApi } from "../review-api";
import { useLoad, useNotice } from "../review-ui";
import type { ReviewContext, StageId } from "./ReviewTab";
import { LoadError } from "./kit";
import "../review.css";

const STAGE: Record<ClassicStage, StageId> = { overview: "overview", setup: "overview", sources: "records", ta: "tiab", ft: "ft", extract: "extract", analysis: "analysis", rob: "rob", certainty: "certainty" };
/** The full panel's view at each stage (ReviewTab's `VIEWS`). */
const VIEW: Partial<Record<ClassicStage, string>> = { setup: "setup", sources: "sources", ta: "reader", ft: "reader", extract: "tools", analysis: "synthesis", rob: "assessors", certainty: "outcomes" };

/** Draws a classic panel with its stage props. */
export function Classic({ cx, render, bare, stage }: { cx: ReviewContext; render: (props: StageProps) => ReactNode; bare?: boolean; stage?: ClassicStage }) {
  const api = useMemo(() => reviewApi(cx.invoke, cx.workspaceId, cx.spec.id), [cx.invoke, cx.workspaceId, cx.spec.id]);
  const viewer = cx.actor.id;
  const { value: summary, error, reload } = useLoad(() => api.summary(viewer), [api, viewer, cx.prisma]);
  const { show, view } = useNotice();
  const changed = useCallback(() => (reload(), cx.reload()), [reload, cx]);
  if (error && !summary) return bare ? null : <LoadError error={error} retry={reload} />;
  if (!summary) return bare ? null : <div className="kx-review-classic" aria-busy="true" />;
  const props: StageProps = {
    api,
    summary,
    viewer,
    invoke: cx.invoke,
    workspaceId: cx.workspaceId,
    reviewId: cx.spec.id,
    active: cx.active,
    onChanged: changed,
    notify: show,
    // A full panel's link to another stage opens that stage's full panel (Setup is Overview ›
    // Setup, Sources is Records › Imports and duplicates, and so on), where the link's target is.
    go: (stage) => {
      const to = STAGE[stage] ?? "overview";
      cx.go(to);
      const view = VIEW[stage];
      if (view) cx.setView(to, view);
    },
  };
  if (bare) return <>{render(props)}</>;
  return (
    <div className="kx-review-classic kx-rv-page" data-stage={stage}>
      <div className="kx-rv-body">{render(props)}</div>
      {view}
    </div>
  );
}
