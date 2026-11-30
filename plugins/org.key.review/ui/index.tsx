// org.key.review in the renderer (docs/architecture/plugin-packages.md): loaded by the shell from
// the packages' ui/index.tsx, never imported. Review v2 (docs/program/review-v2.md) rebuilt the
// review on Key's databases and provides its typed calls as the `org.key.review.v2` seam; its
// UI is built in the UI pass from the shared database views and kit components. Until then the
// v1 surfaces (a review's tab, the sidebar's Reviews row, its sheets, palette rows, "Send to
// review…" and the source-page and database-search seams) stay compiled but unregistered
// behind LEGACY_REVIEW_UI: they call v1 actions that no longer exist.
import { lazyComponent } from "../../../apps/key-office/apps/key/src/renderer/lazy";
import { contributeView } from "../../../apps/key-office/apps/key/src/renderer/contributions/views";
import { contributeSidebarSection } from "../../../apps/key-office/apps/key/src/renderer/contributions/sidebar";
import { contributeMenu, PALETTE_LEAD, type PaletteContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import { contributeHost } from "../../../apps/key-office/apps/key/src/renderer/contributions/hosts";
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { ReviewSend, ReviewSource, ReviewV2Seam } from "./api";
import { reviewV2 } from "./review-v2";
import { newReview, openReviewFile, registerSendToReview, ReviewSheetsHost, ReviewsRow, SendRunToReview } from "./review-entry";
import { ReviewLinks } from "./review-source-links";
import type { ContentSpec } from "../../../apps/key-office/apps/key/src/renderer/WorkspaceContent";

const OWNER = "org.key.review";
/** The v1 review UI (tracker.md, "Review v2": what the UI pass rebuilds). */
export const LEGACY_REVIEW_UI = false;

provideSeam<ReviewV2Seam>(OWNER, "org.key.review.v2", { client: reviewV2 });

if (LEGACY_REVIEW_UI) {
  registerSendToReview();
  const ReviewPage = lazyComponent(() => import("./ReviewPage").then((m) => m.default));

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

  provideSeam<ReviewSource>(OWNER, "org.key.review.source", { ReviewLinks });
  provideSeam<ReviewSend>(OWNER, "org.key.review.send", { SendRunToReview });
}
