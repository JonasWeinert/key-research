// Reading lists (org.key.reading, roadmap L3): the library's Reading lists view (a tab per list,
// the list's sources in its reading order, drag or Alt+↑/↓ to move one, Sort to apply a preset)
// and the item menu's Add to reading list…. The lists, their order and the presets are the
// plugin's Rust actions (`reading.list.*`); every change there is one undo step.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent, type KeyboardEvent } from "react";
import { createRoot } from "react-dom/client";
import { announce, useListboxNav, useRovingTabIndex } from "../../../apps/key-office/apps/key/src/renderer/a11y";
import { ContextMenu } from "../../../apps/key-office/apps/key/src/renderer/context-menu";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { itemAttrs, showMenu, type MenuEntry } from "../../../apps/key-office/apps/key/src/renderer/item-ui";
import { bridge, shortCreators, type Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { onLibraryChanged } from "../../../apps/key-office/apps/key/src/renderer/library-nav";
import { ProgressPage, Waiting } from "../../../apps/key-office/apps/key/src/renderer/motion";
import { Popover } from "../../../apps/key-office/apps/key/src/renderer/shell-kit";
import { readingAction } from "./actions";
import { PRESETS, knownLists, listCount, loadLists, moved, onListsChanged, progressText, type ListPreset, type ReadingListView } from "./lists-model";
import "./lists.css";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const quoted = (name: string) => `“${name}”`;
const NO_LISTS: ReturnType<typeof knownLists> & object = [];
/** The list each workspace showed last. */
const shown = new Map<string, string>();

/** Undo the last step (the list change just made) and read the lists again. */
function undoer(workspaceId: string, after: () => void) {
  return () =>
    void bridge()
      .action("history.undo", { workspaceId })
      .then(() => {
        void loadLists(workspaceId).catch(() => {});
        after();
      });
}

/** The workspace's lists, kept current (for the library's tab and this view). */
export function useReadingLists(workspaceId: string) {
  // The array itself, so a rename (same count) draws again too.
  const lists = useSyncExternalStore(onListsChanged, () => knownLists(workspaceId));
  useEffect(() => void listCount(workspaceId), [workspaceId]);
  return { count: lists?.length ?? 0, lists: lists ?? NO_LISTS };
}

/** Asks for a new list's name in a small popover at `anchor`; null when dismissed. */
export function askListName(anchor: DOMRect, initial = ""): Promise<string | null> {
  return new Promise((resolve) => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const done = (name: string | null) => {
      resolve(name?.trim() ? name.trim() : null);
      setTimeout(() => {
        root.unmount();
        host.remove();
      });
    };
    root.render(<ListNameForm anchor={anchor} initial={initial} onDone={done} />);
  });
}

function ListNameForm({ anchor, initial, onDone }: { anchor: DOMRect; initial: string; onDone: (name: string | null) => void }) {
  const [name, setName] = useState(initial);
  return (
    <Popover anchor={anchor} label="New reading list" onClose={() => onDone(null)} width={260}>
      <form
        className="kx-rlist-name"
        onSubmit={(e) => {
          e.preventDefault();
          onDone(name);
        }}
      >
        <label htmlFor="kx-rlist-name-input">Name</label>
        <input id="kx-rlist-name-input" autoFocus value={name} maxLength={200} placeholder="Reading list" onChange={(e) => setName(e.target.value)} />
        <div className="kx-rlist-name-buttons">
          <button type="button" onClick={() => onDone(null)}>
            Cancel
          </button>
          <button type="submit" disabled={!name.trim()}>
            Create
          </button>
        </div>
      </form>
    </Popover>
  );
}

/** Adds sources to a list and says so (Undo takes it back). */
export async function addToList(workspaceId: string, listId: string, ids: string[]) {
  const { added, list } = await readingAction("reading.list.add", { workspaceId, id: listId, items: ids });
  void loadLists(workspaceId).catch(() => {});
  const message = added ? `Added ${ids.length === 1 ? "" : `${plural(added, "source")} `}to ${quoted(list.name)}` : `Already on ${quoted(list.name)}`;
  toast(message, added ? undoer(workspaceId, () => {}) : undefined);
}

/** Makes a list (asking its name at `anchor`) holding these sources. */
export async function newListWith(workspaceId: string, ids: string[], anchor: DOMRect) {
  const name = await askListName(anchor);
  if (!name) return;
  const list = await readingAction("reading.list.create", { workspaceId, name, items: ids });
  shown.set(workspaceId, list.id);
  void loadLists(workspaceId).catch(() => {});
  toast(ids.length ? `Added ${ids.length === 1 ? "" : `${plural(list.items.length, "source")} `}to the new list ${quoted(list.name)}` : `Made ${quoted(list.name)}`, undoer(workspaceId, () => {}));
}

/** The item menu's Add to reading list…: a menu of the lists, then New list…. */
export async function addToReadingListMenu(workspaceId: string, ids: string[], from?: Element | null) {
  const lists = await loadLists(workspaceId).catch(() => knownLists(workspaceId) ?? []);
  const rect = from?.getBoundingClientRect() ?? new DOMRect(window.innerWidth / 2 - 130, window.innerHeight / 3, 0, 0);
  const report = (e: unknown) => toast(String(e));
  const entries: (MenuEntry | "-")[] = [
    ...lists.map<MenuEntry>((list) => ({ label: list.name, icon: "readingList", run: () => void addToList(workspaceId, list.id, ids).catch(report) })),
    ...(lists.length ? ["-" as const] : []),
    { label: "New list…", icon: "plus", run: () => void newListWith(workspaceId, ids, rect).catch(report) },
  ];
  showMenu({ x: rect.left, y: rect.bottom, entries, anchor: from ?? null });
}

/** The library's Reading lists view: a tab per list and the list's sources in reading order. */
export function ReadingListsView({ invoke, workspaceId, onOpen }: { invoke: Invoke; workspaceId: string; onOpen: (id: string, title: string) => void }) {
  void invoke;
  const { lists } = useReadingLists(workspaceId);
  const [current, setCurrent] = useState<string | undefined>(shown.get(workspaceId));
  const [view, setView] = useState<ReadingListView>();
  const [loading, setLoading] = useState(true);
  const [renaming, setRenaming] = useState(false);
  const [menu, setMenu] = useState<{ kind: "sort" | "more"; anchor: HTMLElement }>();
  const [dragging, setDragging] = useState<number>();
  const [dropAt, setDropAt] = useState<number>();
  const listId = current && lists.some((l) => l.id === current) ? current : lists[0]?.id;
  const report = useCallback((e: unknown) => toast(String(e)), []);

  useEffect(() => {
    setLoading(true);
    void loadLists(workspaceId)
      .catch(report)
      .finally(() => setLoading(false));
  }, [workspaceId, report]);

  const load = useCallback(() => {
    if (!listId) return setView(undefined);
    void readingAction("reading.list.get", { workspaceId, id: listId })
      .then(setView)
      .catch(report);
  }, [workspaceId, listId, report]);
  useEffect(load, [load]);
  // Sources trashed, merged or read elsewhere: the list shows them as they are now.
  useEffect(() => onLibraryChanged(load), [load]);
  useEffect(() => {
    if (listId) shown.set(workspaceId, listId);
  }, [workspaceId, listId]);

  const items = view && view.id === listId ? view.items : [];
  const labels = useMemo(() => items.map((i) => i.title || "Untitled"), [items]);
  const nav = useListboxNav({ id: `kx-rlist-${listId ?? "none"}`, count: items.length, labels, onActivate: (i) => items[i] && onOpen(items[i].id, labels[i]) });
  const tabs = useRovingTabIndex(lists.length, { orientation: "horizontal", initial: Math.max(0, lists.findIndex((l) => l.id === listId)) });
  const active = nav.activeIndex >= 0 && nav.activeIndex < items.length ? nav.activeIndex : -1;

  /** Moves the source at `from` to `to` (optimistically) and saves the order. */
  const move = (from: number, to: number) => {
    if (!view || !listId || from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return;
    const next = moved(items, from, to);
    setView({ ...view, items: next });
    nav.setActiveIndex(to);
    announce(`Moved ${labels[from]} to position ${to + 1} of ${items.length}`);
    void readingAction("reading.list.reorder", { workspaceId, id: listId, items: next.map((i) => i.id) })
      .then(setView)
      .catch((e) => {
        report(e);
        load();
      });
  };

  const sortBy = (preset: ListPreset, label: string) => {
    if (!listId) return;
    void readingAction("reading.list.reorder", { workspaceId, id: listId, preset })
      .then((next) => {
        setView(next);
        announce(`Sorted by ${label.toLowerCase()}`);
        toast(`Sorted ${quoted(next.name)} by ${label.toLowerCase()}`, undoer(workspaceId, load));
      })
      .catch(report);
  };

  const removeActive = () => {
    const item = items[active];
    if (!item || !listId) return;
    void readingAction("reading.list.remove", { workspaceId, id: listId, items: [item.id] })
      .then(({ list }) => {
        setView(list);
        void loadLists(workspaceId).catch(() => {});
        toast(`Removed from ${quoted(list.name)}`, undoer(workspaceId, load));
      })
      .catch(report);
  };

  const deleteList = () => {
    const list = lists.find((l) => l.id === listId);
    if (!list) return;
    void readingAction("reading.list.delete", { workspaceId, id: list.id })
      .then(() => {
        void loadLists(workspaceId).catch(() => {});
        toast(`Deleted ${quoted(list.name)}`, undoer(workspaceId, load));
      })
      .catch(report);
  };

  const rename = (name: string) => {
    setRenaming(false);
    const list = lists.find((l) => l.id === listId);
    if (!list || !name.trim() || name.trim() === list.name) return;
    void readingAction("reading.list.rename", { workspaceId, id: list.id, name })
      .then((next) => {
        setView(next);
        void loadLists(workspaceId).catch(() => {});
      })
      .catch(report);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    // Alt+↑/↓ moves the source; Alt+Home/End to the top or the bottom.
    if (e.altKey && active >= 0 && (e.key === "ArrowUp" || e.key === "ArrowDown" || e.key === "Home" || e.key === "End")) {
      e.preventDefault();
      const to = e.key === "ArrowUp" ? active - 1 : e.key === "ArrowDown" ? active + 1 : e.key === "Home" ? 0 : items.length - 1;
      return move(active, to);
    }
    if ((e.key === "Delete" || e.key === "Backspace") && active >= 0) {
      e.preventDefault();
      return removeActive();
    }
    nav.listProps.onKeyDown(e);
  };

  const dropIndex = (e: DragEvent<HTMLElement>, index: number) => {
    const box = e.currentTarget.getBoundingClientRect();
    return e.clientY > box.top + box.height / 2 ? index + 1 : index;
  };

  const newList = (e: { currentTarget: Element }) => {
    const rect = e.currentTarget.getBoundingClientRect();
    void newListWith(workspaceId, [], rect).catch(report);
  };

  if (!lists.length) {
    return (
      <section className="kx-rlists" aria-label="Reading lists">
        {loading ? (
          <div className="kx-rlists-empty">
            <Waiting kind="reading" size={20} aria-label="Loading reading lists" />
          </div>
        ) : (
          <div className="kx-rlists-empty">
            <Icon name="readingList" size={24} />
            <p>No reading lists yet. Make one, or right-click sources and choose Add to reading list….</p>
            <button type="button" onClick={newList}>
              <Icon name="plus" size={13} /> New list
            </button>
          </div>
        )}
      </section>
    );
  }

  const currentList = lists.find((l) => l.id === listId);
  return (
    <section className="kx-rlists" aria-label="Reading lists">
      <div className="kx-rlists-bar">
        <div className="kx-rlists-tabs" role="tablist" aria-label="Reading lists">
          {lists.map((list, i) => (
            <button
              key={list.id}
              type="button"
              role="tab"
              id={`kx-rlist-tab-${list.id}`}
              aria-selected={list.id === listId}
              aria-controls="kx-rlist-panel"
              {...tabs.getItemProps(i)}
              onClick={() => {
                setCurrent(list.id);
                setRenaming(false);
                nav.setActiveIndex(0);
              }}
            >
              <span>{list.name}</span>
              <span className="kx-count">{list.count.toLocaleString()}</span>
            </button>
          ))}
        </div>
        <div className="kx-rlists-actions">
          <button type="button" aria-label="New list" title="New list" onClick={newList}>
            <Icon name="plus" size={14} />
          </button>
          <button type="button" aria-label="Sort list" title="Sort this list once" aria-haspopup="menu" aria-expanded={menu?.kind === "sort"} disabled={!items.length} onClick={(e) => setMenu({ kind: "sort", anchor: e.currentTarget })}>
            <Icon name="sort" size={14} />
          </button>
          <button type="button" aria-label="List options" title="List options" aria-haspopup="menu" aria-expanded={menu?.kind === "more"} onClick={(e) => setMenu({ kind: "more", anchor: e.currentTarget })}>
            <Icon name="more" size={14} />
          </button>
        </div>
      </div>
      {menu && (
        <ContextMenu anchor={menu.anchor} label={menu.kind === "sort" ? "Sort list by" : "List options"} onClose={() => setMenu(undefined)}>
          {(close) =>
            menu.kind === "sort"
              ? PRESETS.map(([preset, label]) => (
                  <button
                    key={preset}
                    role="menuitem"
                    onClick={() => {
                      close();
                      sortBy(preset, label);
                    }}
                  >
                    {label}
                  </button>
                ))
              : [
                  <button
                    key="rename"
                    role="menuitem"
                    onClick={() => {
                      close();
                      setRenaming(true);
                    }}
                  >
                    <Icon name="pen" size={13} /> Rename…
                  </button>,
                  <button
                    key="delete"
                    role="menuitem"
                    onClick={() => {
                      close();
                      deleteList();
                    }}
                  >
                    <Icon name="trash" size={13} /> Delete list
                  </button>,
                ]
          }
        </ContextMenu>
      )}
      <div className="kx-rlist-panel" id="kx-rlist-panel" role="tabpanel" aria-labelledby={listId ? `kx-rlist-tab-${listId}` : undefined}>
        {renaming && currentList && <RenameInput initial={currentList.name} onDone={rename} />}
        <div className="kx-rlist-tools" role="toolbar" aria-label="Move the selected source">
          <span className="kx-rlist-hint">Drag to reorder, or use Alt+↑ and Alt+↓.</span>
          <button type="button" aria-label="Move up" title="Move up (Alt+↑)" disabled={active <= 0} onClick={() => move(active, active - 1)}>
            <Icon name="arrowUp" size={13} />
          </button>
          <button type="button" aria-label="Move down" title="Move down (Alt+↓)" disabled={active < 0 || active >= items.length - 1} onClick={() => move(active, active + 1)}>
            <Icon name="arrowDown" size={13} />
          </button>
          <button type="button" aria-label="Remove from list" title="Remove from list (Delete)" disabled={active < 0} onClick={removeActive}>
            <Icon name="remove" size={13} />
          </button>
        </div>
        {items.length ? (
          <ol {...nav.listProps} className="kx-rlist" aria-label={`${currentList?.name ?? "Reading list"}, in reading order`} onKeyDown={onKeyDown}>
            {items.map((item, i) => {
              const progress = progressText(item.pagesRead, item.pageCount);
              const meta = [shortCreators(item.creators ?? []), item.year ? String(item.year) : ""].filter(Boolean).join(" · ");
              return (
                <li
                  key={item.id}
                  {...nav.optionProps(i)}
                  {...itemAttrs({ kind: "source", id: item.id, title: labels[i] })}
                  className="kx-rlist-row"
                  data-active={i === active || undefined}
                  data-dragging={dragging === i || undefined}
                  data-drop={dropAt === i ? "before" : dropAt === i + 1 && i === items.length - 1 ? "after" : undefined}
                  aria-posinset={i + 1}
                  aria-setsize={items.length}
                  draggable
                  onClick={() => nav.setActiveIndex(i)}
                  onDoubleClick={() => onOpen(item.id, labels[i])}
                  onDragStart={(e) => {
                    setDragging(i);
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/x-key-reading-list", item.id);
                  }}
                  onDragOver={(e) => {
                    if (dragging === undefined) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    setDropAt(dropIndex(e, i));
                  }}
                  onDrop={(e) => {
                    if (dragging === undefined) return;
                    e.preventDefault();
                    const at = dropIndex(e, i);
                    move(dragging, at > dragging ? at - 1 : at);
                    setDragging(undefined);
                    setDropAt(undefined);
                  }}
                  onDragEnd={() => {
                    setDragging(undefined);
                    setDropAt(undefined);
                  }}
                >
                  <Icon name="grip" size={13} className="kx-rlist-grip" />
                  <span className="kx-rlist-pos" aria-hidden="true">
                    {i + 1}
                  </span>
                  <span className="kx-rlist-text">
                    <span className="kx-rlist-title">{labels[i]}</span>
                    {meta && <span className="kx-rlist-meta">{meta}</span>}
                  </span>
                  {progress && (
                    <span className="kx-rlist-progress" title={progress}>
                      <ProgressPage value={item.progress ?? 0} size={13} />
                      <span>{`${Math.round((item.progress ?? 0) * 100)}%`}</span>
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="kx-rlists-empty">This list is empty. Right-click sources in the library and choose Add to reading list….</p>
        )}
      </div>
    </section>
  );
}

function RenameInput({ initial, onDone }: { initial: string; onDone: (name: string) => void }) {
  const done = useRef(false);
  const finish = (name: string) => {
    if (done.current) return;
    done.current = true;
    onDone(name);
  };
  return (
    <input
      className="kx-rlist-rename"
      autoFocus
      aria-label="List name"
      defaultValue={initial}
      maxLength={200}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={(e) => finish(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") finish(e.currentTarget.value);
        if (e.key === "Escape") finish(initial);
      }}
    />
  );
}
