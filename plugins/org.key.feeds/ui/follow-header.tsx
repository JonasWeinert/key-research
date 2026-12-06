// A follow's header in the Inbox (docs/design/inbox-options/README.md, "A follow's settings
// live in its header"): what it is and when it was checked, how often it checks, where its items
// go, pause, a 30-day record (arrived and kept), a failure with Try again, and a ⋯ menu with
// Rename, Check now, OPML export, the Inbox's settings and Unfollow. It replaces the Feeds &
// alerts sheet; everything that sheet set per follow is here.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ContextMenu } from "../../../apps/key-office/apps/key/src/renderer/context-menu";
import { Icon, type IconName } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { relativeDate, type Collection } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { openWorkspaceSettings } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import { hintText } from "../../../apps/key-office/apps/key/src/renderer/help-content";
import { FEED_KIND_ICON, INTERVALS, feedsChanged, intervalLabel, onFeedsChanged, type FeedKind, type Subscription } from "./feeds-ui";
import { feedsAction, workspaceCollections } from "./actions";
import "./follows.css";

export interface FollowHeaderProps {
  workspaceId: string;
  subscriptionId: string;
  /** Something about the follow changed; `removed` when it was unfollowed (show everything again). */
  onChanged?: (change?: { removed?: boolean }) => void;
  /** Controls the page puts at the end of the title row (search, List/Brief, Review). */
  actions?: ReactNode;
}

const errorText = (e: unknown) => String(e).replace(/^Error: /, "").replace(/^Error invoking remote method '[^']+': /, "").replace(/^Error: /, "");

function ago(at?: number | null) {
  if (!at) return "";
  const minutes = Math.round((Date.now() - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)} h ago`;
  return relativeDate(at).toLowerCase();
}

/** What following it brings, in a few words. */
export function followSubtitle(s: { kind: FeedKind; config: Record<string, unknown> }) {
  const c = s.config;
  switch (s.kind) {
    case "venue":
      return c.articlesOnly ? "Research articles in this journal" : "New issues and online-first articles";
    case "author":
      return c.position === "first" ? "New work with this person as first author" : c.position === "last" ? "New work with this person as last author" : "New work by this person";
    case "topic":
      return "A topic, any journal";
    case "openalex":
      return c.fields === "title" ? "A search alert, in titles" : c.fields === "fulltext" ? "A search alert, in full text" : "A search alert";
    case "pubmed":
      return "A PubMed search";
    case "citing":
      return "New works that cite these sources";
    case "related":
      return "Works OpenAlex lists as related to these";
    case "rss":
      return typeof c.arxiv === "string" ? `arXiv listing ${c.arxiv}` : "A feed address";
  }
}

/** Where a journal follow checks: its own feed (and who said where it is) or OpenAlex. */
export function journalSourceLine(s: Pick<Subscription, "kind" | "feedUrl" | "feedSource" | "feedSourceName">) {
  if (s.kind !== "venue") return null;
  if (!s.feedUrl) return "Checks OpenAlex";
  const by = s.feedSourceName || (s.feedSource === "wikidata" ? "Wikidata" : s.feedSource?.startsWith("publisher:") ? s.feedSource.slice("publisher:".length) : null);
  return by ? `Checks the journal’s feed · ${by}` : "Checks the journal’s feed";
}

/** What went wrong, and what to do about it. */
function problemText(s: Subscription) {
  const code = s.problem;
  const known = ["limited", "unreachable", "gone", "blocked", "not-a-feed", "nothing-to-follow"];
  return hintText(`feeds.problem.${code && known.includes(code) ? code : "other"}` as Parameters<typeof hintText>[0]);
}

export function FollowHeader({ workspaceId, subscriptionId, onChanged, actions }: FollowHeaderProps) {
  const [sub, setSub] = useState<Subscription | null>();
  const [collections, setCollections] = useState<Collection[]>([]);
  const [menu, setMenu] = useState<Element | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(() => {
    let live = true;
    void feedsAction("feeds.subscription.list", { workspaceId })
      .then((list) => live && setSub(list.find((s) => s.id === subscriptionId) ?? null))
      .catch((e) => live && setError(errorText(e)));
    return () => {
      live = false;
    };
  }, [workspaceId, subscriptionId]);
  useEffect(() => {
    setError("");
    setRenaming(false);
    return load();
  }, [load]);
  useEffect(() => onFeedsChanged(() => void load()), [load]);
  useEffect(() => {
    void workspaceCollections(workspaceId)
      .then(setCollections)
      .catch(() => {});
  }, [workspaceId]);

  if (sub === undefined) return <header className="kx-follow-head" aria-busy="true" />;
  if (sub === null)
    return (
      <header className="kx-follow-head">
        <p className="kx-follow-head-gone">{error || "You no longer follow this."}</p>
      </header>
    );

  const update = (patch: { title?: string | null; config?: Record<string, unknown> | null; intervalMinutes?: number | null; paused?: boolean | null }) => {
    setSub({ ...sub, ...(patch.title ? { title: patch.title } : {}), ...(patch.config ? { config: patch.config } : {}), ...(patch.intervalMinutes ? { intervalMinutes: patch.intervalMinutes } : {}), ...(patch.paused != null ? { paused: patch.paused } : {}) });
    void feedsAction("feeds.subscription.update", { workspaceId, id: sub.id, ...patch })
      .then((s) => {
        setSub(s);
        feedsChanged();
        onChanged?.();
      })
      .catch((e) => {
        setError(errorText(e));
        load();
      });
  };
  const check = () => {
    setBusy(true);
    void feedsAction("feeds.refresh", { workspaceId, id: sub.id })
      .then((r) => {
        feedsChanged();
        onChanged?.();
        toast(r.errors.length ? `Still failing: ${r.errors[0].error}` : r.added ? `${r.added} new in the Inbox` : sub.failures ? "Working again; nothing new" : "Nothing new");
      })
      .catch((e) => setError(errorText(e)))
      .finally(() => setBusy(false));
  };
  // A journal follow: its own feed, or OpenAlex ("Look for the journal's feed" looks now).
  const useSource = (use: "openalex" | "feed") => {
    setBusy(true);
    void feedsAction("feeds.journalFeed.use", { workspaceId, id: sub.id, use })
      .then((r) => {
        if (r.subscription) setSub({ ...sub, ...r.subscription });
        feedsChanged();
        onChanged?.();
        toast(use === "openalex" ? "Checks OpenAlex from now on" : r.found ? "Found the journal’s feed; it is checked from now on" : "No feed found for this journal; it keeps checking OpenAlex");
      })
      .catch((e) => setError(errorText(e)))
      .finally(() => setBusy(false));
  };
  const unfollow = () =>
    void feedsAction("feeds.unsubscribe", { workspaceId, id: sub.id })
      .then(() => {
        feedsChanged();
        toast(`Stopped following ${sub.title}`);
        onChanged?.({ removed: true });
      })
      .catch((e) => setError(errorText(e)));
  const exportOpml = async (only: boolean) => {
    const path = await shellUi.choosePath({
      mode: "save",
      title: only ? `Export ${sub.title} as OPML` : "Export what you follow as OPML",
      defaultPath: only ? `${sub.title.replace(/[\\/:*?"<>|]+/g, " ").trim() || "Follow"}.opml` : "Key feeds.opml",
      extensions: ["opml"],
    });
    if (!path) return;
    try {
      const out = await feedsAction("feeds.opml.export", { workspaceId, path, ids: only ? [sub.id] : null });
      toast(`Exported ${out.count} ${out.count === 1 ? "follow" : "follows"}`);
    } catch (e) {
      setError(errorText(e));
    }
  };
  const auto = typeof sub.config.autoCollection === "string" ? sub.config.autoCollection : "";
  const failing = sub.failures > 0 && !!sub.lastError;
  const when = sub.paused ? "paused" : sub.checkedAt ? `checked ${ago(sub.checkedAt)}` : "not checked yet";
  // The last 30 days, as the kernel counts them (kept = added to the library).
  const record = sub.recent;
  const peak = Math.max(1, ...(record?.bins.map((b) => b.arrived) ?? [1]));
  const menuItem = (close: () => void, label: string, icon: IconName, run: () => void, danger?: boolean) => (
    <button
      key={label}
      role="menuitem"
      data-danger={danger || undefined}
      onClick={() => {
        close();
        run();
      }}
    >
      <Icon name={icon} size={12} />
      {label}
    </button>
  );

  return (
    <header className="kx-follow-head" data-paused={sub.paused || undefined}>
      <div className="kx-follow-head-title">
        <span className="kx-follow-tile" aria-hidden="true">
          <Icon name={FEED_KIND_ICON[sub.kind]} size={16} />
        </span>
        <div className="kx-follow-head-name">
          {renaming ? (
            <RenameField
              value={sub.title}
              onDone={(title) => {
                setRenaming(false);
                if (title && title !== sub.title) update({ title });
              }}
            />
          ) : (
            <h2 onDoubleClick={() => setRenaming(true)} title="Double-click to rename">
              {sub.title}
            </h2>
          )}
          <small>
            {followSubtitle(sub)} · {when}
          </small>
          {sub.kind === "venue" && <small title={sub.feedUrl ?? "Asks OpenAlex for this journal’s new works"}>{journalSourceLine(sub)}</small>}
        </div>
        <span className="kx-follow-spring" />
        {actions}
        <button type="button" className="kx-follow-icon-button" aria-label={`More for ${sub.title}`} title="More" aria-haspopup="menu" onClick={(e) => setMenu(e.currentTarget)}>
          <Icon name="more" size={14} />
        </button>
      </div>
      <div className="kx-follow-head-settings">
        <label className="kx-follow-pill" title="How often Key checks, while it is open">
          <small>Checks</small>
          <select aria-label={`How often to check ${sub.title}`} value={sub.intervalMinutes} onChange={(e) => update({ intervalMinutes: Number(e.target.value) })}>
            {[...new Set([...INTERVALS, sub.intervalMinutes])]
              .sort((a, b) => a - b)
              .map((m) => (
                <option key={m} value={m}>
                  {intervalLabel(m)}
                </option>
              ))}
          </select>
          <Icon name="chevronDown" size={10} />
        </label>
        <label className="kx-follow-pill" data-on={auto || undefined} title={hintText("feeds.auto-collection")}>
          <small>Items go to</small>
          <select
            aria-label={`Where new items from ${sub.title} go`}
            value={auto}
            onChange={(e) => {
              const config = { ...sub.config };
              if (e.target.value) config.autoCollection = e.target.value;
              else delete config.autoCollection;
              update({ config });
            }}
          >
            <option value="">Inbox only</option>
            {auto && !collections.some((c) => c.id === auto) && <option value={auto}>Inbox and a collection</option>}
            {collections.map((c) => (
              <option key={c.id} value={c.id}>
                Inbox and {c.name}
              </option>
            ))}
          </select>
          <Icon name="chevronDown" size={10} />
        </label>
        <button type="button" className="kx-follow-pill" title={sub.paused ? "Check it again" : "Stop checking for now; nothing is removed"} onClick={() => update({ paused: !sub.paused })}>
          <Icon name={sub.paused ? "play" : "pause"} size={11} />
          {sub.paused ? "Resume" : "Pause"}
        </button>
        {record && (
          <div className="kx-follow-record" title="What arrived from it in the last 30 days, and what you kept (added to your library)">
            <span className="kx-follow-spark" aria-hidden="true">
              {record.bins.map((b, i) => (
                <i key={i} style={{ height: `${Math.round((b.arrived / peak) * 14) + 2}px` }} data-kept={b.kept > 0 || undefined} />
              ))}
            </span>
            <span>
              Last 30 days: <b>{record.arrived}</b> arrived · <b>{record.kept}</b> kept
            </span>
          </div>
        )}
      </div>
      {failing && (
        <div className="kx-follow-warn" role="status">
          <Icon name="warning" size={13} />
          <span title={sub.lastError ?? undefined}>{problemText(sub)}</span>
          <button type="button" className="kx-settings-button" disabled={busy} onClick={check}>
            {busy ? "Trying…" : "Try again"}
          </button>
        </div>
      )}
      {error && (
        <p className="kx-inline-error" role="alert">
          {error}
        </p>
      )}
      {menu && (
        <ContextMenu anchor={menu} label={`${sub.title} menu`} onClose={() => setMenu(null)}>
          {(close) => [
            menuItem(close, "Rename…", "pen", () => setRenaming(true)),
            menuItem(close, busy ? "Checking…" : "Check now", "retry", check),
            ...(sub.kind === "venue"
              ? [sub.feedUrl ? menuItem(close, "Use OpenAlex instead", "databaseSearch", () => useSource("openalex")) : menuItem(close, busy ? "Looking…" : "Look for the journal’s feed", "feed", () => useSource("feed"))]
              : []),
            menuItem(close, "Export this follow as OPML…", "export", () => void exportOpml(true)),
            menuItem(close, "Export all follows as OPML…", "export", () => void exportOpml(false)),
            menuItem(close, "Inbox settings…", "gear", () => openWorkspaceSettings("feeds" as Parameters<typeof openWorkspaceSettings>[0], workspaceId)),
            <hr key="sep" />,
            menuItem(close, "Unfollow", "remove", unfollow, true),
          ]}
        </ContextMenu>
      )}
    </header>
  );
}

function RenameField({ value, onDone }: { value: string; onDone: (title: string | null) => void }) {
  const [text, setText] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const finish = (title: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(title);
  };
  return (
    <input
      ref={ref}
      className="kx-follow-rename"
      aria-label="Name"
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => finish(text.trim() || null)}
      onKeyDown={(e) => {
        if (e.key === "Enter") finish(text.trim() || null);
        else if (e.key === "Escape") {
          e.stopPropagation();
          finish(null);
        } else return;
        e.preventDefault();
      }}
    />
  );
}
