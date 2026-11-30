// org.key.review in the renderer: a review's tab and the sidebar's Reviews row.
import { lazyComponent } from "../lazy";
import { contributeView } from "../contributions/views";
import { contributeSidebarSection } from "../contributions/sidebar";
import { ReviewsRow } from "../review/review-entry";
import type { ContentSpec } from "../WorkspaceContent";

const OWNER = "org.key.review";
const ReviewPage = lazyComponent(() => import("../review/ReviewPage").then((m) => m.default));

contributeView<ContentSpec>(OWNER, { id: "review", title: "Review", icon: "checklist", opens: ["review"], ui: { kind: "native", component: "review" } }, ({ invoke, workspaceId, viewId, spec, active }) =>
  spec.entityId && <ReviewPage invoke={invoke} workspaceId={workspaceId} reviewId={spec.entityId} viewId={viewId} active={active} />,
);
contributeSidebarSection(OWNER, { id: "reviews", title: "Reviews", icon: "checklist", order: 300, when: "workspace.open" }, {
  render: (cx) => <ReviewsRow invoke={cx.invoke} workspaceId={cx.workspaceId!} currentId={cx.content?.section === "review" ? (cx.content.entityId as string | undefined) : undefined} />,
});
