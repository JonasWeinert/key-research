// org.key.review in the renderer (docs/architecture/plugin-packages.md): loaded by the shell from
// the packages' ui/index.tsx, never imported. Review v2 (docs/program/review-v2.md) is a review
// built on Key's databases; its UI (ui/v2/) is the review's tab, the sidebar's Reviews row, its
// sheets, palette rows, "Send to review…" for selections and database search runs, and the
// source page's review links. Its typed calls are the `org.key.review.v2` seam.
import { lazyComponent } from "../../../apps/key-office/apps/key/src/renderer/lazy";
import { contributeView } from "../../../apps/key-office/apps/key/src/renderer/contributions/views";
import { contributeSidebarSection } from "../../../apps/key-office/apps/key/src/renderer/contributions/sidebar";
import { contributeActivityItem } from "../../../apps/key-office/apps/key/src/renderer/contributions/activity";
import { contributeMenu, PALETTE_LEAD, type PaletteContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import { contributeHost } from "../../../apps/key-office/apps/key/src/renderer/contributions/hosts";
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { provideInsertTargets } from "../../../apps/key-office/apps/key/src/renderer/contributions/insert-targets";
import { browserInsertTargets, copyInsertTarget } from "./v2/insert-targets";
import type { ReviewSend, ReviewSource, ReviewV2Seam, ReviewViewer } from "./api";
import { viewerFor } from "./v2/viewer-seam";
import { reviewV2 } from "./review-v2";
import { newReview, openReviewFile, registerSendToReview, ReviewSheetsHost, ReviewsRow, SendRunToReview } from "./v2/entry";
// A source page's review links: each linked record with its differences to compare, and records
// that may be the source, to confirm (the engine's ported link actions).
import { ReviewLinks } from "./review-source-links";
import type { ContentSpec } from "../../../apps/key-office/apps/key/src/renderer/WorkspaceContent";

const OWNER = "org.key.review";

provideSeam<ReviewV2Seam>(OWNER, "org.key.review.v2", { client: reviewV2 });
// Places for outputs (`documents.insertTargets`): Overleaf and Google Docs through the browser
// extension, and Copy last.
provideInsertTargets(OWNER, "browser", browserInsertTargets, 20);
provideInsertTargets(OWNER, "copy", copyInsertTarget, 1000);
registerSendToReview();
const ReviewTab = lazyComponent(() => import("./v2/ReviewTab").then((m) => m.ReviewTab));

contributeView<ContentSpec>(OWNER, { id: "review", title: "Review", icon: "review", opens: ["review"], ui: { kind: "native", component: "review" } }, ({ invoke, workspaceId, viewId, spec, active }) =>
  spec.entityId && workspaceId ? (
    <ReviewTab
      invoke={invoke}
      workspaceId={workspaceId}
      reviewId={spec.entityId}
      viewId={viewId}
      active={active}
      reveal={(spec as { recordId?: string }).recordId ? { recordId: (spec as { recordId?: string }).recordId!, stage: (spec as { stage?: string }).stage } : undefined}
      // `stage` may name a view too ("tiab:reader": the stage's full tool panel).
      initialStage={(spec as { recordId?: string }).recordId ? undefined : ((spec as { stage?: string }).stage?.split(":")[0] as never)}
      initialView={(spec as { stage?: string }).stage?.split(":")[1]}
    />
  ) : null,
);
contributeSidebarSection(OWNER, { id: "reviews", title: "Reviews", icon: "review", order: 300, when: "workspace.open" }, {
  render: (cx) => <ReviewsRow invoke={cx.invoke} workspaceId={cx.workspaceId!} currentId={cx.content?.section === "review" ? (cx.content.entityId as string | undefined) : undefined} />,
});
// The activity bar's Reviews: the sidebar's list of reviews.
contributeActivityItem(OWNER, { id: "reviews", title: "Reviews", icon: "review", order: 600, when: "workspace.open" }, {
  current: (cx) => cx.section === "review",
  run: (cx) => cx.revealSidebar("reviews"),
});
contributeHost(OWNER, { id: "review-sheets", slot: "app.start", order: 40 }, { render: () => <ReviewSheetsHost /> });
// S12: the sidebar's Reviews, from the palette (and pinned): the sidebar shown at that section.
contributeMenu<PaletteContext>(OWNER, { menu: "palette", action: "reviews", title: "Show reviews", icon: "review", group: PALETTE_LEAD, order: 55, when: "workspace.open" }, {
  keywords: "systematic reviews list sidebar",
  run: () => void window.dispatchEvent(new CustomEvent("key:reveal-sidebar", { detail: "reviews" })),
});
contributeMenu<PaletteContext>(OWNER, { menu: "palette", action: "review-new", title: "New systematic review…", icon: "review", group: PALETTE_LEAD, order: 60, when: "workspace.open" }, {
  keywords: "systematic review screening prisma meta-analysis cochrane covidence rayyan",
  run: ({ workspaceId }) => workspaceId && newReview(workspaceId),
});
contributeMenu<PaletteContext>(OWNER, { menu: "palette", action: "review-open", title: "Open review file…", icon: "openFile", group: PALETTE_LEAD, order: 70, when: "workspace.open" }, {
  keywords: "systematic review import merge",
  run: ({ workspaceId }) => workspaceId && openReviewFile(workspaceId),
});
provideSeam<ReviewSource>(OWNER, "org.key.review.source", { ReviewLinks });
provideSeam<ReviewSend>(OWNER, "org.key.review.send", { SendRunToReview });
provideSeam<ReviewViewer>(OWNER, "org.key.review.viewer", { viewerFor: (workspaceId, databaseId) => viewerFor(workspaceId, databaseId) });
