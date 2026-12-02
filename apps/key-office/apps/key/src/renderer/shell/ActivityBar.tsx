// The activity bar (Settings › Appearance › Layout): a column of icons at the window's edge,
// like VS Code's, each opening a part of Key. Plugins contribute the items
// (contributions/activity.tsx); the person's order and hidden items come from the kernel with
// the layout. Keyboard: arrows move between items, Return opens one, Option-arrows move it.
import { useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { Icon, isIconName } from "../icons";
import { activityItems, activityLook, activityWhenContext, arrangeActivity, moveActivity, type ActivityContext, type ActivityEntry } from "../contributions/activity";
import { pluginsRevision, subscribePlugins } from "../contributions/lifecycle";
import { useContributionPoint } from "../contributions/registry";
import { accepts } from "../contributions/when";
import type { ActivityChoice } from "../../shared/shell-layout";

/** The shell's own items (Settings) sit at the bar's foot, apart from the rest. */
const FOOT_OWNER = "org.key.shell";

function Item({ entry, cx, focusable, onKey, label }: { entry: ActivityEntry; cx: ActivityContext; focusable: boolean; onKey(e: KeyboardEvent<HTMLButtonElement>): void; label: string }) {
  const badge = entry.native.useBadge?.(cx) ?? 0;
  const { icon } = activityLook(entry);
  const current = entry.native.current?.(cx) ?? false;
  const shown = badge > 99 ? "99+" : String(badge);
  const name = badge ? `${label}, ${entry.native.badgeLabel?.(badge) ?? shown}` : label;
  return (
    <button
      type="button"
      className="kx-activity-button"
      data-activity-id={`${entry.owner}/${entry.data.id}`}
      aria-label={name}
      aria-current={current ? "page" : undefined}
      title={label}
      tabIndex={focusable ? 0 : -1}
      onKeyDown={onKey}
      onClick={() => entry.native.run(cx)}
    >
      <Icon name={isIconName(icon) ? icon : "puzzle"} size={20} />
      {badge > 0 && <span className="kx-activity-badge" aria-hidden>{shown}</span>}
    </button>
  );
}

export function ActivityBar({ cx, choice, side, onOrder }: { cx: ActivityContext; choice: ActivityChoice; side: "left" | "right"; onOrder(order: string[]): void }) {
  useContributionPoint(activityItems);
  // An item's look may follow another plugin's switch (activityLook).
  useSyncExternalStore(subscribePlugins, pluginsRevision);
  const when = activityWhenContext(cx);
  const arranged = arrangeActivity(activityItems.all().filter((e) => accepts(e.data.when, when)), choice);
  const shown = arranged.filter((a) => !a.hidden);
  const [focusId, setFocusId] = useState<string>();
  const bar = useRef<HTMLDivElement>(null);
  const ids = shown.map((a) => a.id);
  const focusable = ids.includes(focusId ?? "") ? focusId : (shown.find((a) => a.entry.native.current?.(cx))?.id ?? ids[0]);
  const focus = (id: string) => {
    setFocusId(id);
    [...(bar.current?.querySelectorAll<HTMLElement>("[data-activity-id]") ?? [])].find((el) => el.dataset.activityId === id)?.focus();
  };
  const onKey = (id: string) => (e: KeyboardEvent<HTMLButtonElement>) => {
    const at = ids.indexOf(id);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      if (e.altKey) {
        // The whole bar's order, hidden items included, so they keep their places.
        const all = arranged.map((a) => a.id);
        const target = ids[Math.max(0, Math.min(ids.length - 1, at + step))];
        onOrder(moveActivity(all, id, all.indexOf(target) - all.indexOf(id)));
        requestAnimationFrame(() => focus(id));
      } else focus(ids[(at + step + ids.length) % ids.length]);
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      focus(e.key === "Home" ? ids[0] : ids[ids.length - 1]);
    }
  };
  const render = (list: typeof shown) =>
    list.map((a) => <Item key={a.id} entry={a.entry} cx={cx} focusable={a.id === focusable} onKey={onKey(a.id)} label={activityLook(a.entry).title} />);
  return (
    <div className="kx-activity-bar key-ui-root" data-side={side} role="toolbar" aria-orientation="vertical" aria-label="Activity bar" ref={bar} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setFocusId(undefined)}>
      <div className="kx-activity-band" aria-hidden />
      <div className="kx-activity-buttons">{render(shown.filter((a) => a.entry.owner !== FOOT_OWNER))}</div>
      <div className="kx-activity-foot">{render(shown.filter((a) => a.entry.owner === FOOT_OWNER))}</div>
    </div>
  );
}
