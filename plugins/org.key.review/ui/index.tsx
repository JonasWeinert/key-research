// org.key.review in the renderer (docs/architecture/plugin-packages.md): loaded by the shell from
// the packages' ui/index.tsx, never imported. A review's tab, the sidebar's Reviews row, its
// sheets (the hosts point), its palette rows, "Send to review…" in the selection menus
// (review-entry.tsx) and the seams other plugins draw from: a source page's reviews and a
// database search's "Send to review…". Switched off, all of them go at once.
import { lazyComponent } from "../../../apps/key-office/apps/key/src/renderer/lazy";
import { contributeView } from "../../../apps/key-office/apps/key/src/renderer/contributions/views";
import { contributeSidebarSection } from "../../../apps/key-office/apps/key/src/renderer/contributions/sidebar";
import { contributeActivityItem } from "../../../apps/key-office/apps/key/src/renderer/contributions/activity";
import { contributeMenu, PALETTE_LEAD, type PaletteContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import { contributeHost } from "../../../apps/key-office/apps/key/src/renderer/contributions/hosts";
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { ReviewSend, ReviewSource } from "./api";
import { newReview, openReviewFile, ReviewSheetsHost, ReviewsRow, SendRunToReview } from "./review-entry";
import { ReviewLinks } from "./review-source-links";
import type { ContentSpec } from "../../../apps/key-office/apps/key/src/renderer/WorkspaceContent";

const OWNER = "org.key.review";
const ReviewPage = lazyComponent(() => import("./ReviewPage").then((m) => m.default));

contributeView<ContentSpec>(OWNER, { id: "review", title: "Review", icon: "checklist", opens: ["review"], ui: { kind: "native", component: "review" } }, ({ invoke, workspaceId, viewId, spec, active }) =>
  spec.entityId && <ReviewPage invoke={invoke} workspaceId={workspaceId} reviewId={spec.entityId} viewId={viewId} active={active} />,
);
contributeSidebarSection(OWNER, { id: "reviews", title: "Reviews", icon: "checklist", order: 300, when: "workspace.open" }, {
  render: (cx) => <ReviewsRow invoke={cx.invoke} workspaceId={cx.workspaceId!} currentId={cx.content?.section === "review" ? (cx.content.entityId as string | undefined) : undefined} />,
});
// The activity bar's Reviews: the sidebar's list of reviews.
contributeActivityItem(OWNER, { id: "reviews", title: "Reviews", icon: "checklist", order: 600, when: "workspace.open" }, {
  current: (cx) => cx.section === "review",
  run: (cx) => cx.revealSidebar("reviews"),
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
