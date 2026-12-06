// Vertical tabs (Settings › Appearance › Layout, Arc and Edge style): every group's tabs listed
// down the side of the window, under a header per group when the window is split, pinned tabs
// as a row of icons above the rest, and a narrow mode of icons only. Each group still has a
// header above its content (GroupHeader) with the shown tab's title and the group's controls.
// Keyboard: arrows move between tabs, Return shows one, Option-arrows reorder, Delete closes.
// Dragging a row reorders it, moves it to another group's list, splits it into a new group or
// moves it into one when dropped on the content (as the horizontal strip's drag does), and opens
// it in a new window when dropped outside. Items dragged in from elsewhere open in tabs, and
// resting on a tab opens it, as on the strip.
import { useEffect, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon } from "../icons";
import { FirstUseTip } from "../explain";
import { foldedAway, TabKindIcon, TagChip, tabItemDrop, withTagChips, type DropTarget, type TabsApi, type TabSummary } from "../tab-strip";

/** How long an item dragged in from elsewhere rests on a tab before that tab opens (tab-strip.tsx). */
const SPRING_DELAY = 650;

export interface SideGroup {
  id: string;
  tabs: TabSummary[];
  focused: boolean;
  api: TabsApi;
}

/** A group's name in the list: Left and Right for two, numbers beyond. */
export const groupName = (index: number, count: number) => (count === 2 ? ["Left", "Right"][index] : `Group ${index + 1}`);

function Glyph({ tab }: { tab: TabSummary }) {
  return <span className="kx-vtab-glyph" aria-hidden>{tab.favicon ? <img src={tab.favicon} alt="" draggable={false} /> : <TabKindIcon kind={tab.kind} />}</span>;
}

interface Drag { pointerId: number; tabId: string; groupId: string; startY: number; moved: boolean; over?: { groupId: string; index: number }; content?: DropTarget; outside?: boolean }

export function VerticalTabs({ groups, narrow, onNarrow, onFocusGroup, lead, underLights, side = "left", locateDrop, onContentDrag, lone = false, style }: {
  groups: SideGroup[];
  narrow: boolean;
  onNarrow(narrow: boolean): void;
  onFocusGroup(groupId: string): void;
  /** The leading control in the title band (the sidebar toggle while it is collapsed). */
  lead?: ReactNode;
  /** Its title band starts under the traffic lights. */
  underLights?: boolean;
  /** Which side of the content the list is on: its narrow button points the way it grows. */
  side?: "left" | "right";
  /** What releasing a dragged tab over the content would do (App's, shared with the strips). */
  locateDrop?: (x: number, y: number, drag: { tabId: string; groupId: string }) => DropTarget | undefined;
  /** A drag entered (true) or left the content: native views are swapped for still frames. */
  onContentDrag?: (dragging: boolean) => void;
  /** The only tab of the only window: it cannot be torn off. */
  lone?: boolean;
  style?: CSSProperties;
}) {
  const root = useRef<HTMLElement>(null);
  const spring = useRef<{ id: string; timer: ReturnType<typeof setTimeout> } | undefined>(undefined);
  const [itemOver, setItemOver] = useState<string>();
  // Document tabs are sibling native views that see neither a press here nor a focus change:
  // relay presses anywhere in the window so they dismiss their popovers (the strip does the same).
  const relayApi = groups[0]?.api;
  useEffect(() => {
    if (!relayApi) return;
    const relay = () => relayApi.notifyChromePressed?.();
    document.addEventListener("pointerdown", relay, true);
    return () => document.removeEventListener("pointerdown", relay, true);
  }, [relayApi]);
  const [focusId, setFocusId] = useState<string>();
  const [drag, setDrag] = useState<Drag | null>(null);
  const all = groups.flatMap((g) => g.tabs.map((t) => ({ tab: t, group: g })));
  const focusable = all.some((x) => x.tab.id === focusId) ? focusId : (groups.find((g) => g.focused) ?? groups[0])?.tabs.find((t) => t.active)?.id;
  const focus = (id: string | undefined) => {
    if (!id) return;
    setFocusId(id);
    [...(root.current?.querySelectorAll<HTMLElement>("[data-tab-id]") ?? [])].find((el) => el.dataset.tabId === id)?.focus();
  };
  const onKey = (group: SideGroup, tab: TabSummary, index: number) => (e: KeyboardEvent<HTMLDivElement>) => {
    const at = all.findIndex((x) => x.tab.id === tab.id);
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && e.altKey) {
      e.preventDefault();
      void group.api.reorder(tab.id, index + (e.key === "ArrowUp" ? -1 : 1));
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      focus(all[(at + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length]?.tab.id);
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      focus((e.key === "Home" ? all[0] : all[all.length - 1])?.tab.id);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      void group.api.activate(tab.id);
    } else if ((e.key === "Delete" || e.key === "Backspace") && !e.metaKey && tab.closable) {
      e.preventDefault();
      void group.api.close(tab.id);
    } else if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
      e.preventDefault();
      const r = e.currentTarget.getBoundingClientRect();
      void group.api.showTabMenu?.(tab.id, Math.round(r.right), Math.round(r.top));
    }
  };

  // Esc cancels a drag wherever focus is.
  const dragging = !!drag?.moved;
  useEffect(() => {
    if (!dragging) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      setDrag((d) => {
        if (d?.content) onContentDrag?.(false);
        return null;
      });
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [dragging, onContentDrag]);

  /** Where a row dragged to y would land: the group list under it and the index there. */
  const dropAt = (x: number, y: number) => {
    const lists = [...(root.current?.querySelectorAll<HTMLElement>("[data-vtabs-group]") ?? [])];
    const list = lists.find((el) => {
      const r = el.getBoundingClientRect();
      return y >= r.top - 4 && y <= r.bottom + 4 && x >= r.left && x <= r.right;
    });
    if (!list) return undefined;
    const rows = [...list.querySelectorAll<HTMLElement>(".kx-vtab:not([data-pinned])")].map((el) => el.getBoundingClientRect());
    const found = rows.findIndex((r) => y < r.top + r.height / 2);
    const pinned = list.querySelectorAll(".kx-vtab[data-pinned]").length;
    return { groupId: list.dataset.vtabsGroup!, index: pinned + (found < 0 ? rows.length : found) };
  };
  const down = (group: SideGroup, tab: TabSummary) => (e: PointerEvent<HTMLDivElement>) => {
    if (e.button === 1) {
      e.preventDefault();
      if (tab.closable) void group.api.close(tab.id);
      return;
    }
    if (e.button !== 0 || (e.target as HTMLElement).closest(".kx-vtab-close")) return;
    if (!tab.active || !group.focused) void group.api.activate(tab.id);
    if (tab.pinned) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ pointerId: e.pointerId, tabId: tab.id, groupId: group.id, startY: e.clientY, moved: false });
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const moved = drag.moved || Math.abs(e.clientY - drag.startY) > 4;
    const over = moved ? dropAt(e.clientX, e.clientY) : undefined;
    const outside = moved && (e.clientX < 0 || e.clientY < 0 || e.clientX > window.innerWidth || e.clientY > window.innerHeight);
    const inList = !!root.current?.contains(document.elementFromPoint(e.clientX, e.clientY));
    const content = moved && !over && !outside && !inList ? locateDrop?.(e.clientX, e.clientY, { tabId: drag.tabId, groupId: drag.groupId }) : undefined;
    if (!!content !== !!drag.content) onContentDrag?.(!!content);
    setDrag({ ...drag, moved, over, content, outside });
  };
  const up = (commit: boolean) => (e: PointerEvent<HTMLDivElement>) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    setDrag(null);
    if (drag.content) onContentDrag?.(false);
    const over = drag.over;
    if (!commit || !drag.moved) return;
    const from = groups.find((g) => g.id === drag.groupId);
    if (!over) {
      if (drag.content?.drop) void from?.api.dropTab?.(drag.content.drop);
      else if (drag.outside && !lone) void from?.api.tearOff?.(drag.tabId);
      return;
    }
    const source = groups.find((g) => g.id === drag.groupId)!;
    if (over.groupId === drag.groupId) {
      const from = source.tabs.findIndex((t) => t.id === drag.tabId);
      void source.api.reorder(drag.tabId, over.index > from ? over.index - 1 : over.index);
    } else void source.api.dropTab?.({ kind: "move", tabId: drag.tabId, groupId: over.groupId, index: over.index });
  };

  /** Items dragged in from elsewhere: resting on a tab opens it; dropped, they open in tabs. */
  const itemDrag = (group: SideGroup) => ({
    onDragOver: (e: DragEvent<HTMLElement>) => {
      if (!tabItemDrop.has(e.dataTransfer)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      setItemOver(group.id);
      const id = (e.target as HTMLElement).closest<HTMLElement>("[data-tab-id]")?.dataset.tabId;
      if (id === spring.current?.id) return;
      clearTimeout(spring.current?.timer);
      spring.current = id ? { id, timer: setTimeout(() => void group.api.activate(id), SPRING_DELAY) } : undefined;
    },
    onDragLeave: (e: DragEvent<HTMLElement>) => {
      if (e.currentTarget.contains(e.relatedTarget as Node)) return;
      setItemOver(undefined);
      clearTimeout(spring.current?.timer);
      spring.current = undefined;
    },
    onDrop: (e: DragEvent<HTMLElement>) => {
      setItemOver(undefined);
      clearTimeout(spring.current?.timer);
      spring.current = undefined;
      const items = tabItemDrop.read(e.dataTransfer);
      if (!items.length) return;
      e.preventDefault();
      if (!group.focused) onFocusGroup(group.id);
      for (const item of items.slice(0, 8)) tabItemDrop.open(item, "tab", item.title);
    },
  });

  const row = (group: SideGroup, tab: TabSummary, index: number) => (
    <div
      key={tab.id}
      className="kx-vtab"
      role="tab"
      data-tab-id={tab.id}
      data-pinned={tab.pinned || undefined}
      data-tag-color={tab.tag?.color}
      hidden={foldedAway(tab) || undefined}
      data-dragging={drag?.moved && drag.tabId === tab.id ? "" : undefined}
      aria-selected={tab.active}
      aria-label={tab.title}
      title={narrow || tab.pinned ? tab.title : undefined}
      tabIndex={tab.id === focusable ? 0 : -1}
      onKeyDown={onKey(group, tab, index)}
      onPointerDown={down(group, tab)}
      onPointerMove={move}
      onPointerUp={up(true)}
      onPointerCancel={up(false)}
      onContextMenu={(e) => {
        e.preventDefault();
        void group.api.showTabMenu?.(tab.id, e.clientX, e.clientY);
      }}
    >
      <Glyph tab={tab} />
      {!narrow && !tab.pinned && <span className="kx-vtab-label">{tab.title}</span>}
      {!narrow && !tab.pinned && tab.closable && (
        <button type="button" className="kx-vtab-close" tabIndex={-1} title="Close tab" aria-label={`Close ${tab.title}`} onClick={(e) => { e.stopPropagation(); void group.api.close(tab.id); }}>
          <Icon name="close" size={11} />
        </button>
      )}
    </div>
  );

  return (
    <nav ref={root} className="kx-vtabs key-ui-root" data-narrow={narrow || undefined} data-lights={underLights || undefined} aria-label="Tabs" style={style} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setFocusId(undefined)}>
      <div className="kx-vtabs-band">
        {lead}
        <span className="kx-vtabs-spacer" />
        <button type="button" className="kx-vtabs-button" data-command-id="layout.narrow-tabs" title={narrow ? "Widen the tab list" : "Narrow the tab list"} aria-label={narrow ? "Widen the tab list" : "Narrow the tab list"} aria-pressed={narrow} onClick={() => onNarrow(!narrow)}>
          <Icon name={(narrow ? side === "left" : side === "right") ? "chevronRight" : "chevronLeft"} size={13} />
        </button>
      </div>
      <FirstUseTip help="tip.split-tabs" anchor=".kx-vtabs-list" side={side === "left" ? "right" : "below"} when={all.length > 2} delay={2500} />
      <div className="kx-vtabs-scroll">
        {groups.map((group, g) => {
          const pinned = group.tabs.filter((t) => t.pinned);
          const rest = group.tabs.filter((t) => !t.pinned);
          const name = groupName(g, groups.length);
          return (
            <section key={group.id} className="kx-vtabs-group" data-focused={group.focused || undefined} data-vtabs-group={group.id} data-drop={(drag?.over?.groupId === group.id && drag.groupId !== group.id) || itemOver === group.id ? "" : undefined} aria-label={groups.length > 1 ? `${name} group` : "Tabs"} onPointerDownCapture={() => !group.focused && onFocusGroup(group.id)} {...itemDrag(group)}>
              {groups.length > 1 && (
                <header className="kx-vtabs-head">
                  {narrow ? <span className="kx-vtabs-rule" aria-hidden /> : <><span>{name}</span><small>{group.tabs.length}</small></>}
                </header>
              )}
              {pinned.length > 0 && (
                <div className="kx-vtabs-pinned" role="tablist" aria-label={`Pinned tabs${groups.length > 1 ? `, ${name}` : ""}`} aria-orientation="horizontal">
                  {pinned.map((t) => row(group, t, group.tabs.indexOf(t)))}
                </div>
              )}
              <div className="kx-vtabs-list" role="tablist" aria-label={groups.length > 1 ? `${name} tabs` : "Tabs"} aria-orientation="vertical">
                {withTagChips(
                  rest,
                  (t) => {
                    const index = group.tabs.indexOf(t);
                    const marker = drag?.moved && drag.over?.groupId === group.id && drag.over.index === index;
                    return [marker ? <div key="marker" className="kx-vtab-marker" aria-hidden /> : null, row(group, t, index)];
                  },
                  (tag, count) => [<TagChip key={`tag:${tag.id}`} tag={tag} count={count} api={group.api} vertical />],
                )}
                {drag?.moved && drag.over?.groupId === group.id && drag.over.index >= group.tabs.length && <div className="kx-vtab-marker" aria-hidden />}
              </div>
              <button
                type="button"
                className="kx-vtab kx-vtab-new"
                title="New tab"
                aria-label={groups.length > 1 ? `New tab in the ${name.toLowerCase()} group` : "New tab"}
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  void group.api.showNewMenu(Math.round(r.left), Math.round(r.bottom));
                }}
              >
                <span className="kx-vtab-glyph" aria-hidden><Icon name="plus" size={14} /></span>
                {!narrow && <span className="kx-vtab-label">New tab</span>}
              </button>
            </section>
          );
        })}
      </div>
      {drag?.moved && drag.content && createPortal(
        <>
          <div className="kx-tab-drag-hint" role="status" aria-live="polite" style={{ left: 12 }}>
            <span>{drag.content.label}</span>
            <span className="kx-tab-drag-hint-key">Esc to cancel</span>
          </div>
          {drag.content.preview && <div className="key-pane-drop-preview" aria-hidden="true" style={{ left: drag.content.preview.x + 4, top: drag.content.preview.y + 4, width: Math.max(0, drag.content.preview.width - 8), height: Math.max(0, drag.content.preview.height - 8) }} />}
        </>,
        document.body,
      )}
    </nav>
  );
}

/** A group's header above its content under vertical tabs: the shown tab, and the group's own
 *  controls (share, split, the sidebar toggle). Its blank space drags the window. */
export function GroupHeader({ tab, focused, lead, trailing, onFocus, onMenu, style }: { tab?: TabSummary; focused: boolean; lead?: ReactNode; trailing?: ReactNode; onFocus(): void; /** The group's tab list (the strip's "All tabs in this group"). */ onMenu?(x: number, y: number): void; style?: CSSProperties }) {
  return (
    <div className="kx-tabs kx-group-header" data-focused={focused || undefined} data-group-header="" style={style} onPointerDownCapture={() => !focused && onFocus()}>
      <div className="kx-tabs-inset" />
      {lead}
      <div className="kx-group-header-title">
        {tab && <Glyph tab={tab} />}
        <span>{tab?.title ?? "No tab"}</span>
      </div>
      {trailing}
      {onMenu && (
        <button type="button" className="kx-tabs-button kx-tabs-all" title="All tabs in this group" aria-label="All tabs in this group" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); onMenu(Math.round(r.left), Math.round(r.bottom)); }}>
          <Icon name="tabs" size={16} />
        </button>
      )}
    </div>
  );
}
