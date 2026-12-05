// The sidebar's Inbox row and, nested beneath it like collections under Library, what the Inbox
// follows (docs/design/inbox-options/README.md): a disclosure arrow, "Fits your library", then
// each follow with its unread count, or an amber dot when its last check failed. A + on hover
// of the Inbox row opens the Follow field. Choosing a follow shows the Inbox narrowed to it
// (inbox-follow.ts). Follows come from org.key.feeds through its `org.key.feeds.inbox` seam;
// with feeds off the row is a plain Inbox row, as before.
import { useCallback, useEffect, useState } from "react";
import { Icon, type IconName } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { useSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import type { SidebarContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/sidebar";
import type { FeedsInbox, Subscription } from "../../org.key.feeds/ui/api";
import { onInboxChanged, onInboxSeen, useInboxCounts } from "./inbox-events";
import { setInboxFollow, useInboxFollow } from "./inbox-follow";
import "./inbox-sidebar.css";

/** The sidebar's grid (native.css): a 12px gutter, then the icon; 12px per level. */
const indent = (depth: number) => `min(${2 + depth * 12}px, 40%)`;
/** Follows grouped as the feeds manager groups them: journals, people, topics, searches, citations, feeds. */
const KIND_ORDER = ["venue", "author", "topic", "openalex", "pubmed", "citing", "rss"];
const openKey = (workspaceId?: string) => `key.sidebar.inbox:${workspaceId}`;

function useFollows(feeds: FeedsInbox | undefined, workspaceId?: string) {
  const [follows, setFollows] = useState<Subscription[]>([]);
  const [fits, setFits] = useState(0);
  const read = useCallback(() => {
    if (!feeds || !workspaceId) {
      setFollows([]);
      setFits(0);
      return;
    }
    void feeds
      .subscriptions(workspaceId)
      .then(setFollows)
      .catch(() => setFollows([]));
    // "Fits your library" is the kernel's (subscriptionId "fits"); without it, no count.
    void libraryAction("library.inbox.items", { workspaceId, subscriptionId: "fits", view: "unread", limit: 1 })
      .then((page) => setFits(page.total ?? page.unread ?? 0))
      .catch(() => setFits(0));
  }, [feeds, workspaceId]);
  useEffect(() => {
    read();
    const timer = setInterval(read, 60_000);
    const off = onInboxChanged(read);
    const offSeen = onInboxSeen(read);
    return () => {
      clearInterval(timer);
      off();
      offSeen();
    };
  }, [read]);
  return { follows, fits };
}

export function InboxSidebar({ cx }: { cx: SidebarContext }) {
  const feeds = useSeam<FeedsInbox>("org.key.feeds.inbox");
  const workspaceId = cx.workspaceId;
  const unread = useInboxCounts(workspaceId)?.unread ?? 0;
  const selected = useInboxFollow();
  const { follows, fits } = useFollows(feeds, workspaceId);
  const [open, setOpen] = useState(() => localStorage.getItem(openKey(workspaceId)) !== "closed");
  const [adding, setAdding] = useState(false);
  useEffect(() => setOpen(localStorage.getItem(openKey(workspaceId)) !== "closed"), [workspaceId]);
  const toggle = (next: boolean) => {
    setOpen(next);
    try {
      localStorage.setItem(openKey(workspaceId), next ? "open" : "closed");
    } catch {
      /* a per-viewer convenience */
    }
  };
  const inInbox = cx.content?.section === "inbox";
  const show = (id: string | null) => {
    setInboxFollow(id);
    cx.openContent({ section: "inbox", workspaceId });
  };
  const nested = !!feeds && !!workspaceId;
  const sorted = [...follows].sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.title.localeCompare(b.title));
  const inboxCurrent = inInbox && !selected;

  const sub = (id: string, icon: IconName, title: string, count: number, warning: string | null, paused = false) => {
    const current = inInbox && selected === id;
    return (
      <div key={id} role="treeitem" aria-selected={current} aria-level={2}>
        <div className="kx-tree-row kx-inbox-follow" data-current={current} data-quiet={(!count && !warning) || paused || undefined} style={{ paddingLeft: indent(1) }}>
          <span className="kx-tree-disclosure" aria-hidden="true" />
          <button className="kx-tree-label" aria-current={current ? "page" : undefined} title={warning ?? (paused ? `${title} (paused)` : title)} onClick={() => show(id)}>
            <Icon name={icon} />
            <span>{title}</span>
            {warning ? <i className="kx-inbox-follow-warn" aria-label="Its last check failed" /> : <small aria-label={count ? `${count} unread` : undefined}>{count ? count.toLocaleString() : ""}</small>}
          </button>
        </div>
      </div>
    );
  };

  return (
    <>
      <nav className="kx-tree kx-inbox-tree" role="tree" aria-label="Inbox">
        <div role="treeitem" aria-expanded={nested ? open : undefined} aria-selected={inboxCurrent} aria-level={1}>
          <div className="kx-tree-row kx-library-row" data-current={inboxCurrent} style={{ paddingLeft: indent(0) }}>
            {nested ? (
              <button className="kx-tree-disclosure" aria-label={open ? "Hide what you follow" : "Show what you follow"} title={open ? "Hide what you follow" : "Show what you follow"} tabIndex={-1} onClick={() => toggle(!open)}>
                <Icon name="chevronRight" size={10} style={{ transform: open ? "rotate(90deg)" : undefined }} />
              </button>
            ) : (
              <span className="kx-tree-disclosure" aria-hidden="true" />
            )}
            <button
              className="kx-tree-label"
              aria-current={inboxCurrent ? "page" : undefined}
              title="Works you saved for later and new works from what you follow"
              onClick={() => show(null)}
              onKeyDown={(e) => {
                if (!nested) return;
                if (e.key === "ArrowRight" && !open) toggle(true);
                else if (e.key === "ArrowLeft" && open) toggle(false);
                else return;
                e.preventDefault();
              }}
            >
              <Icon name="inbox" />
              <span>Inbox</span>
              <small aria-label={unread ? `${unread} unread` : undefined}>{unread ? unread.toLocaleString() : ""}</small>
            </button>
            {nested && (
              <span className="kx-tree-actions">
                <button aria-label="Follow something" title="Follow something" onClick={() => setAdding(true)}>
                  <Icon name="plus" size={11} />
                </button>
              </span>
            )}
          </div>
          {nested && open && (
            <div role="group" className="kx-library-collections">
              {sub("fits", "star", "Fits your library", fits, null)}
              {sorted.map((s) => sub(s.id, feeds.kindIcon[s.kind] ?? "feed", s.title, s.unread, s.failures > 0 && s.lastError ? `${s.title}: its last check failed (${s.lastError})` : null, s.paused))}
            </div>
          )}
        </div>
      </nav>
      {adding && feeds && workspaceId && (
        <feeds.FollowField
          workspaceId={workspaceId}
          onClose={() => setAdding(false)}
          onFollowed={(s) => {
            toggle(true);
            show(s.id);
          }}
        />
      )}
    </>
  );
}
