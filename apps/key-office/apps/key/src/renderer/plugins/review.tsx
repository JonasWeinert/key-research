// org.key.review in the renderer: a review's tab, the sidebar's Reviews row, its sheets and its
// palette rows.
import { lazyComponent } from "../lazy";
import { contributeView } from "../contributions/views";
import { contributeSidebarSection } from "../contributions/sidebar";
import { contributeMenu, PALETTE_LEAD, type PaletteContext } from "../contributions/menus";
import { contributeHost } from "../contributions/hosts";
import { newReview, openReviewFile, ReviewSheetsHost, ReviewsRow, SendRunToReview, type ReviewSearchRuns } from "../review/review-entry";
import { provideSeam } from "../contributions/seams";
import type { ContentSpec } from "../WorkspaceContent";

const OWNER = "org.key.review";
const ReviewPage = lazyComponent(() => import("../review/ReviewPage").then((m) => m.default));

contributeView<ContentSpec>(OWNER, { id: "review", title: "Review", icon: "checklist", opens: ["review"], ui: { kind: "native", component: "review" } }, ({ invoke, workspaceId, viewId, spec, active }) =>
  spec.entityId && <ReviewPage invoke={invoke} workspaceId={workspaceId} reviewId={spec.entityId} viewId={viewId} active={active} />,
);
contributeSidebarSection(OWNER, { id: "reviews", title: "Reviews", icon: "checklist", order: 300, when: "workspace.open" }, {
  render: (cx) => <ReviewsRow invoke={cx.invoke} workspaceId={cx.workspaceId!} currentId={cx.content?.section === "review" ? (cx.content.entityId as string | undefined) : undefined} />,
});
contributeHost(OWNER, { id: "review-sheets", slot: "app.start", order: 40 }, { render: ({ invoke }) => <ReviewSheetsHost invoke={invoke} /> });
contributeMenu<PaletteContext>(OWNER, { menu: "palette", action: "review-new", title: "New systematic review…", icon: "checklist", group: PALETTE_LEAD, order: 60, when: "workspace.open" }, {
  keywords: "systematic review screening prisma meta-analysis cochrane covidence rayyan",
  run: ({ workspaceId }) => workspaceId && newReview(workspaceId),
});
contributeMenu<PaletteContext>(OWNER, { menu: "palette", action: "review-open", title: "Open review file…", icon: "checklist", group: PALETTE_LEAD, order: 70, when: "workspace.open" }, {
  keywords: "systematic review import merge",
  run: ({ workspaceId, invoke }) => workspaceId && invoke && openReviewFile(invoke, workspaceId),
});
// Database search's results offer "Send to review" (org.key.literature draws it from here).
provideSeam<ReviewSearchRuns>(OWNER, "org.key.review.searchRuns", { SendRunToReview });
