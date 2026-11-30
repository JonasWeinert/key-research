// org.key.feeds in the renderer (docs/architecture/plugin-packages.md): loaded by the shell from
// the packages' ui/index.tsx, never imported. Everything it shows is a contribution: the sidebar's
// Inbox row (with its quiet unread count), the status bar's new-items item, the workspace
// settings page, and the seams other plugins draw from (following, and feeds in the Inbox).
// Switched off, every one of them goes at once and comes back when it is switched on.
import { createElement } from "react";
import { contributeSidebarItem } from "../../../apps/key-office/apps/key/src/renderer/contributions/sidebar";
import { contributeStatusItem } from "../../../apps/key-office/apps/key/src/renderer/contributions/status";
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { contributeSettingsPage } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import type { FeedsFollow, FeedsInbox } from "./api";
import { FeedsManager, FeedsSheet } from "./FeedsManager";
import { FEED_KIND_ICON, FollowButton, KIND_LABEL, follow, inboxStatusItem, openInbox, useFeedCounts, whyHere } from "./feeds-ui";
import "../../../apps/key-office/apps/key/src/renderer/inbox.css";

const OWNER = "org.key.feeds";

contributeSidebarItem(OWNER, { id: "inbox", title: "Inbox", icon: "inbox", order: 200, when: "workspace.open" }, {
  hint: "New works from the feeds and alerts you follow",
  current: (cx) => cx.content?.section === "inbox",
  open: (cx) => cx.openContent({ section: "inbox", workspaceId: cx.workspaceId }),
  useCount: (cx) => useFeedCounts(cx.invoke, cx.workspaceId!)?.unread ?? 0,
  countLabel: (count) => `${count} unread`,
});

// Nothing unless new items came in.
contributeStatusItem(OWNER, { id: "inbox", order: 300 }, {
  use: ({ invoke, workspaceId }) => {
    const item = inboxStatusItem(useFeedCounts(invoke, workspaceId));
    return item && { item, onClick: () => openInbox(workspaceId) };
  },
});

contributeSettingsPage(
  OWNER,
  "workspace",
  2,
  { id: "feeds", label: "Feeds & alerts", icon: "feed", keywords: "inbox rss atom opml journal table of contents arxiv blog follow author alert citations subscriptions" },
  ({ invoke, workspaceId }) => (invoke && workspaceId ? createElement(FeedsManager, { invoke, workspaceId }) : null),
);

provideSeam<FeedsFollow>(OWNER, "org.key.feeds.follow", { follow, FollowButton });
provideSeam<FeedsInbox>(OWNER, "org.key.feeds.inbox", { kindLabel: KIND_LABEL, kindIcon: FEED_KIND_ICON, whyHere, ManageSheet: FeedsSheet });
