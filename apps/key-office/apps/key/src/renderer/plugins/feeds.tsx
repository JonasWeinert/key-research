// org.key.feeds in the renderer: the sidebar's Inbox row (with its quiet unread count) and the
// status bar's new-items item.
import { contributeSidebarItem } from "../contributions/sidebar";
import { useFeedCounts } from "../feeds-ui";
import "../inbox.css";

const OWNER = "org.key.feeds";

contributeSidebarItem(OWNER, { id: "inbox", title: "Inbox", icon: "inbox", order: 200, when: "workspace.open" }, {
  hint: "New works from the feeds and alerts you follow",
  current: (cx) => cx.content?.section === "inbox",
  open: (cx) => cx.openContent({ section: "inbox", workspaceId: cx.workspaceId }),
  useCount: (cx) => useFeedCounts(cx.invoke, cx.workspaceId!)?.unread ?? 0,
  countLabel: (count) => `${count} unread`,
});
