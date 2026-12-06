import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { useNavigation } from "../../../apps/key-office/apps/key/src/renderer/commands/useNavigation";
import { sendNavigationKey } from "../../../apps/key-office/apps/key/src/renderer/commands/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ContextMenu } from "../../../apps/key-office/apps/key/src/renderer/DatabaseView";
import { Icon, type IconName } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { openItemAt, shellContext, toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { EmptyState } from "../../../apps/key-office/apps/key/src/renderer/explain";
import { itemAttrs, itemMenuEntries, selectItems, showMenu, type MenuEntry } from "../../../apps/key-office/apps/key/src/renderer/item-ui";
import { bridge, type Invoke, type Note } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { FilesItems, LinkedFile } from "../../org.key.files/ui/api";
import { notesChanged, noteTitle } from "../../../apps/key-office/apps/key/src/renderer/note-events";
import { useNotesOn } from "../../../apps/key-office/apps/key/src/renderer/note-editing";
import { useDismiss, within } from "@key-reader/ui/dismiss";
import { describeCount, sendToNote } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { seam, useSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { DatabasePages } from "../../org.key.databases/ui/api";
import type { CanvasItems } from "../../org.key.canvas/ui/api";
import type { WebLink, WebLinksSeam } from "../../org.key.web/ui/api";
import { hasItemDrag, readItemDrag, setItemDrag } from "./item-links";
import { sidebarClick } from "../../../apps/key-office/apps/key/src/renderer/sidebar-intent";
import type { SidebarContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/sidebar";
import { isPresentationFile, openDocumentFile } from "../../../apps/key-office/apps/key/src/renderer/open-file";
import RenameField from "../../../apps/key-office/apps/key/src/renderer/RenameField";
import { addDocuments, dragDocumentKind, dragHasFiles, dragPassedOn, dropFiles, onDragEnded, type FileTarget } from "./workspace-files";
import { SHORTCUTS, clickSelection, isLinkedKey, nameProblem, rangeOf, treeCommand, typeAhead, type LinkedRows, type TreeHost } from "../../../apps/key-office/apps/key/src/renderer/tree-keys";
import {
  ROOT,
  addFolder,
  buildTree,
  descendants,
  emptyLayout,
  keepDormant,
  isFolder,
  moveNodes,
  parentOf,
  parseLayout,
  removeFolder,
  renameFolder,
  sortTree,
  type SidebarLayout,
  type Tree,
} from "../../../apps/key-office/apps/key/src/renderer/sidebar-tree";

/** A note, canvas, page or document listed in the Workspace section. */
export interface WorkspaceEntry {
  key: string;
  /** "file": a document filed into one of the section's folders (`file:<linked file id>`).
   *  "weblink": a linked web project, such as an Overleaf project (org.key.web's). */
  kind: "note" | "canvas" | "record" | "file" | "weblink";
  id: string;
  title: string;
  icon: IconName;
  /** note | canvas | page | database | document, for the filter. */
  type: "note" | "canvas" | "page" | "document";
  updatedAt?: number;
  /** What a drag into another app carries. */
  text?: string;
  /** A linked web project's address. */
  url?: string;
}
type Filter = "all" | WorkspaceEntry["type"];
type Sort = "manual" | "title" | "kind" | "edited";
const FILTERS: [Filter, string][] = [
  ["all", "All items"],
  ["note", "Notes"],
  ["canvas", "Canvases"],
  ["page", "Pages"],
  ["document", "Documents"],
];
const SORTS: [Sort, string][] = [
  ["manual", "Manual order"],
  ["title", "Name"],
  ["kind", "Kind"],
  ["edited", "Last edited"],
];
const NODE_DRAG_TYPE = "application/x-key-sidebar-node";
const LAYOUT_KEY = "sidebar.workspace";
type Place = "before" | "inside" | "after";
/** The sidebar's grid (native.css): a 12px gutter, then the icon; 12px per level. */
const indent = (depth: number) => `min(${2 + depth * 12}px, 40%)`;
/** Typed letters within this long are one type-ahead search. */
const TYPE_AHEAD_MS = 900;
/** Canvases are org.key.canvas's, reached through its seam (absent while it is off). */
const CANVAS_ITEMS = "org.key.canvas.items";
/** Linked folders and their files (org.key.files): the sidebar lists them while it is on. */
const FILES_ITEMS = "org.key.files.items";
const canvasItems = () => seam<CanvasItems>(CANVAS_ITEMS);
/** Linked web projects (org.key.web): listed while it is on, opened as browser tabs. */
const WEB_LINKS = "org.key.web.links";
const webLinks = () => seam<WebLinksSeam>(WEB_LINKS);
/** Linked web projects are no item kind of links, mentions or the inspector: they stay out of
 *  the shared selection, item drags and the common item menu. */
const isItem = (entry: WorkspaceEntry) => entry.kind !== "weblink";
const isFileKey = (key: string) => key.startsWith("file:");
const fileEntry = (file: Pick<LinkedFile, "id" | "name">): WorkspaceEntry => ({
  key: `file:${file.id}`,
  kind: "file",
  id: file.id,
  title: file.name,
  icon: isPresentationFile(file.name) ? "fileSlides" : "fileDoc",
  type: "document",
});

/**
 * The sidebar's Workspace section: the workspace's notes, canvases, pages and documents
 * in an order and folders the user arranges by dragging, like Finder or Notion. The
 * arrangement is stored in the workspace (`store_ui_set`), so every window shows the same.
 * Documents dropped from Finder are copied into the workspace (workspace-files.ts): onto a
 * folder here they are filed into it too. The tree takes the keys of Finder and VS Code on a
 * Mac (tree-keys.ts), across these rows and the linked folders' (LinkedFolders).
 */
export default function WorkspaceSection({
  invoke,
  workspaceId,
  name,
  entries: given,
  currentKey,
  onOpen,
  itemDrop,
  createMenu,
  onNewNote,
  dormant,
}: {
  invoke: Invoke;
  workspaceId?: string;
  /** Items not listed because their plugin is off (notes, canvases): their places are kept. */
  dormant?: (key: string) => boolean;
  name: string;
  entries: WorkspaceEntry[];
  /** The focused pane's item. */
  currentKey?: string;
  onOpen: (entry: WorkspaceEntry) => void;
  /** Drop handling for items dragged onto a note or canvas row (link it, add a card). */
  itemDrop: (entry: WorkspaceEntry) => Record<string, unknown>;
  /** The create button and its menu, from the shell. */
  createMenu: ReactNode;
  /** Creates a note and answers it, so it can be filed into a folder; none while notes is off. */
  onNewNote?: () => Promise<{ id: string } | undefined>;
}) {
  const [layout, setLayout] = useState<SidebarLayout>(emptyLayout);
  /** A linked web project row's project (org.key.web's). */
  const weblink = (id: string): WebLink | undefined => {
    const entry = entries.find((e) => e.kind === "weblink" && e.id === id);
    return entry?.url ? { id, service: "overleaf", url: entry.url, title: entry.title, addedAt: 0 } : undefined;
  };
  const weblinkMenu = (entry: WorkspaceEntry): MenuEntry[] => {
    const link = weblink(entry.id);
    const links = webLinks();
    if (!link || !links || !workspaceId) return [];
    return [
      { label: "Open in New Group", icon: "split", run: () => void links.open(workspaceId, link, { beside: true, fromViewId: shellContext().viewId }) },
      { label: "Open in Default Browser", icon: "external", run: () => void links.openInBrowser(link) },
      { label: "Copy Link", icon: "link", run: () => void navigator.clipboard.writeText(link.url) },
    ];
  };
  const [view, setView] = useState<{ filter: Filter; sort: Sort }>(() => {
    try {
      return { filter: "all", sort: "manual", ...JSON.parse(localStorage.getItem("key.sidebar.workspace.view") || "{}") };
    } catch {
      return { filter: "all", sort: "manual" };
    }
  });
  const openKey = `key.sidebar.folders:${workspaceId}`;
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const [renaming, setRenaming] = useState<string>();
  const [drop, setDrop] = useState<{ key: string; place: Place }>();
  /** A drag of documents from Finder: the folder it would land in ("@root": the section). */
  const [fileDrop, setFileDrop] = useState<string>();
  const [viewMenu, setViewMenu] = useState<{ x: number; y: number }>();
  const [selected, setSelected] = useState<string[]>([]);
  const [focusKey, setFocusKey] = useState<string>();
  const anchor = useRef<string | undefined>(undefined);
  const typed = useRef<{ text: string; at: number }>({ text: "", at: 0 });
  /** What ⌘C copied here (items), told apart from the system clipboard by its text. */
  const clip = useRef<{ keys: string[]; text: string } | undefined>(undefined);
  const linkedRows = useRef<LinkedRows | undefined>(undefined);
  const tree$ = useRef<HTMLElement>(null);
  const dragging = useRef<string | null>(null);
  const hoverOpen = useRef<{ key: string; timer: number } | null>(null);
  // The highlights go when the drag ends anywhere (a linked folder's row stops the drop it
  // takes, so the section never hears of it); the section's own also while a row takes the drag.
  useEffect(
    () =>
      onDragEnded(() => {
        setFileDrop(undefined);
        if (hoverOpen.current) clearTimeout(hoverOpen.current.timer);
        hoverOpen.current = null;
      }),
    [],
  );
  const rootPassed = useMemo(() => dragPassedOn(() => setFileDrop((at) => (at === "@root" ? undefined : at))), []);
  /** Documents filed into folders here: their linked files, by id (null: gone). */
  const [files, setFiles] = useState<Map<string, LinkedFile | null>>(new Map());
  const linkedFolders = useSeam<FilesItems>(FILES_ITEMS);

  useEffect(() => {
    try {
      localStorage.setItem("key.sidebar.workspace.view", JSON.stringify(view));
    } catch {}
  }, [view]);
  useEffect(() => {
    try {
      setOpened(new Set(JSON.parse(localStorage.getItem(openKey) || "[]")));
    } catch {
      setOpened(new Set());
    }
    setSelected([]);
    setFocusKey(undefined);
  }, [openKey]);
  const toggle = (key: string, open?: boolean) =>
    setOpened((now) => {
      const next = new Set(now);
      (open ?? !next.has(key)) ? next.add(key) : next.delete(key);
      try {
        localStorage.setItem(openKey, JSON.stringify([...next]));
      } catch {}
      return next;
    });

  // The arrangement, from the store; another window's change arrives as a window event.
  const load = useCallback(() => {
    if (!workspaceId) return setLayout(emptyLayout());
    void libraryAction("workspace.uiState.get", { key: LAYOUT_KEY, workspaceId })
      .then((value) => setLayout(parseLayout(value)))
      .catch(() => setLayout(emptyLayout()));
  }, [invoke, workspaceId]);
  useEffect(() => {
    load();
    window.addEventListener("key:sidebar-layout", load);
    return () => window.removeEventListener("key:sidebar-layout", load);
  }, [load]);
  const save = (given: SidebarLayout, undo?: SidebarLayout, message?: string) => {
    if (given === layout || !workspaceId) return;
    // Items of a plugin that is off are not listed; their places are kept for its return.
    const next = dormant ? keepDormant(given, layout, dormant) : given;
    setLayout(next);
    void libraryAction("workspace.uiState.set", { key: LAYOUT_KEY, value: next, workspaceId }).catch((e) => toast(String(e)));
    if (message && undo) toast(message, () => save(undo));
  };

  // Documents filed into folders: their names, read again when a linked folder changes.
  const fileIds = useMemo(() => [...new Set(Object.values(layout.children).flat().filter(isFileKey).map((k) => k.slice(5)))], [layout.children]);
  const readFiles = useCallback(
    (ids: string[]) => {
      if (!workspaceId || !ids.length) return;
      // Filed documents are the library's (`library.document.get`), there whether or not Files is on.
      void Promise.all(ids.map((id) => libraryAction("library.document.get", { workspaceId, id }).catch(() => null))).then((found) =>
        setFiles((now) => {
          const next = new Map(now);
          ids.forEach((id, i) => next.set(id, found[i] && !found[i]!.missing ? found[i] : null));
          return next;
        }),
      );
    },
    [invoke, workspaceId],
  );
  useEffect(() => readFiles(fileIds.filter((id) => !files.has(id))), [fileIds]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => bridge().on("linked-folders-changed", () => readFiles(fileIds)), [readFiles, fileIds]);
  const entries = useMemo(() => [...given, ...fileIds.flatMap((id) => (files.get(id) ? [fileEntry(files.get(id)!)] : []))], [given, fileIds, files]);

  const byKey = useMemo(() => new Map(entries.map((e) => [e.key, e])), [entries]);
  // Filed documents still being looked up stay where they are filed.
  const tree = useMemo(() => buildTree(layout, [...entries.map((e) => e.key), ...fileIds.filter((id) => !files.has(id)).map((id) => `file:${id}`)]), [layout, entries, fileIds, files]);
  const label = (key: string) => (isFolder(key) ? (layout.folders[key]?.name ?? "Folder") : (byKey.get(key)?.title ?? ""));
  const shown: Tree = useMemo(() => {
    if (view.sort === "manual") return tree;
    const kindOrder = ["note", "canvas", "page", "document"];
    return sortTree(tree, (a, b) => {
      const x = byKey.get(a),
        y = byKey.get(b);
      if (view.sort === "kind" && x && y && x.type !== y.type) return kindOrder.indexOf(x.type) - kindOrder.indexOf(y.type);
      if (view.sort === "edited") return (y?.updatedAt ?? 0) - (x?.updatedAt ?? 0);
      return label(a).localeCompare(label(b), undefined, { sensitivity: "base", numeric: true });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tree, view.sort, byKey, layout.folders]);
  // A filter hides other kinds, and folders with nothing of that kind inside.
  const visible = (key: string): boolean =>
    view.filter === "all" || (isFolder(key) ? [...descendants(shown, key)].some((k) => !isFolder(k) && byKey.get(k)?.type === view.filter) : byKey.get(key)?.type === view.filter);

  /** Puts dragged keys before/after/inside `target` (null: the end of the top level). */
  const place = (keys: string[], target: string | null, where: Place) => {
    const parent = !target ? ROOT : where === "inside" ? target : (parentOf(shown, target) ?? ROOT);
    const list = shown.get(parent) ?? [];
    const index = !target || where === "inside" ? list.length : list.indexOf(target) + (where === "after" ? 1 : 0);
    // Dragging in a sorted view keeps what it shows as the new manual order.
    const next = moveNodes(view.sort === "manual" ? layout : { ...layout, children: Object.fromEntries(shown) }, shown, keys, parent, index);
    if (next === layout) return;
    if (view.sort !== "manual") setView({ ...view, sort: "manual" });
    if (where === "inside" && target) toggle(target, true);
    const moved = keys.length === 1 ? `“${label(keys[0])}”` : `${keys.length} items`;
    save(next, layout, where === "inside" && target ? `Moved ${moved} to ${label(target)}` : undefined);
  };
  const newFolder = (parent = ROOT) => {
    const { layout: next, key } = addFolder(layout, shown, "New folder", parent, parent === ROOT ? 0 : undefined);
    if (parent !== ROOT) toggle(parent, true);
    save(next);
    setRenaming(key);
    setSelected([key]);
    setFocusKey(key);
  };
  const deleteFolders = (keys: string[]) => {
    const before = layout;
    let next = layout;
    for (const key of keys) next = removeFolder(next, buildTree(next, entries.map((e) => e.key)), key);
    save(next, before, keys.length === 1 ? `Removed the folder ${label(keys[0])}; its items moved up` : `Removed ${keys.length} folders; their items moved up`);
  };
  /** Files keys into a folder (ROOT: the top), after `after` when given; the new ones are listed when they arrive. */
  const fileInto = (folder: string, keys: string[], after?: string) => {
    if (!keys.length) return;
    const children = Object.fromEntries(tree);
    for (const k of Object.keys(children)) children[k] = children[k].filter((c) => !keys.includes(c));
    const list = [...(children[folder] ?? [])];
    const at = after && list.includes(after) ? list.indexOf(after) + 1 : list.length;
    list.splice(at, 0, ...keys);
    if (folder !== ROOT) toggle(folder, true);
    save({ ...layout, children: { ...children, [folder]: list } });
  };
  const newNoteIn = async (folder: string) => {
    const note = await onNewNote?.();
    if (!note) return;
    // The new note isn't listed yet: file it by key, the tree picks it up when it arrives.
    if (folder !== ROOT) fileInto(folder, [`note:${note.id}`]);
  };
  /** The folder a row stands for when something goes "into" it: itself, or the one it is in. */
  const folderAt = (key?: string) => (!key || isLinkedKey(key) ? ROOT : isFolder(key) ? key : (parentOf(shown, key) ?? ROOT));

  // ── Documents from Finder ──
  /** Documents added for a folder here are filed into it (they live in Documents). */
  const filed = (folder: string, result: Awaited<ReturnType<typeof addDocuments>>) => {
    if (!result || folder === ROOT) return;
    const ids = result.added.map((a) => a.fileId).filter((id): id is string => !!id);
    setFiles((now) => {
      const next = new Map(now);
      for (const a of result.added) if (a.fileId) next.set(a.fileId, { id: a.fileId, name: a.name, absPath: a.path } as LinkedFile);
      return next;
    });
    fileInto(folder, ids.map((id) => `file:${id}`));
  };
  const fileDropProps = (folder: string) => ({
    onDragOver: (e: React.DragEvent<HTMLElement>) => {
      if (!workspaceId || !dragHasFiles(e.dataTransfer) || dragDocumentKind(e.dataTransfer) === "none") return false;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "copy";
      // A row that stands for the section (the space after the last row) is the section's own.
      if (folder === ROOT) rootPassed.took(e);
      setFileDrop(folder === ROOT ? "@root" : folder);
      if (folder !== ROOT && !opened.has(folder) && hoverOpen.current?.key !== folder) {
        if (hoverOpen.current) clearTimeout(hoverOpen.current.timer);
        hoverOpen.current = { key: folder, timer: window.setTimeout(() => toggle(folder, true), 650) };
      }
      return true;
    },
    onDrop: (e: React.DragEvent<HTMLElement>) => {
      if (!workspaceId || !dragHasFiles(e.dataTransfer) || dragDocumentKind(e.dataTransfer) === "none") return false;
      e.preventDefault();
      e.stopPropagation();
      setFileDrop(undefined);
      void dropFiles(invoke, workspaceId, e.dataTransfer, {}, { alwaysAsk: e.altKey }).then((result) => filed(folder, result));
      return true;
    },
  });

  const dragProps = (key: string, depth: number) => ({
    draggable: renaming !== key,
    onDragStart: (e: React.DragEvent<HTMLElement>) => {
      dragging.current = key;
      e.dataTransfer.setData(NODE_DRAG_TYPE, key);
      e.dataTransfer.effectAllowed = "copyMove";
      const entry = byKey.get(key);
      if (entry && isItem(entry)) {
        setItemDrag(e.dataTransfer, [{ kind: entry.kind as "note", id: entry.id, title: entry.title }]);
        if (entry.text) e.dataTransfer.setData("text/plain", entry.text);
      }
    },
    onDragEnd: () => {
      dragging.current = null;
      setDrop(undefined);
    },
    "data-drop": drop?.key === key ? drop.place : fileDrop === key ? "inside" : undefined,
    "data-depth": depth,
  });
  /** Rows take rows dragged within the section and documents from Finder; other item drops go to `fallback` (a note or canvas row). */
  const dropProps = (key: string | null, fallback?: Record<string, unknown>) => {
    const other = (name: string, e: React.DragEvent) => (fallback?.[name] as ((e: React.DragEvent) => void) | undefined)?.(e);
    const files = fileDropProps(folderAt(key ?? undefined));
    return {
      onDragOver: (e: React.DragEvent<HTMLElement>) => {
        if (files.onDragOver(e)) return;
        if (!e.dataTransfer.types.includes(NODE_DRAG_TYPE) || !dragging.current) return other("onDragOver", e);
        if (key && descendants(shown, dragging.current).has(key)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "move";
        if (!key) return setDrop({ key: "@end", place: "after" });
        const rect = e.currentTarget.getBoundingClientRect();
        const y = (e.clientY - rect.top) / rect.height;
        const where: Place = isFolder(key) ? (y < 0.28 ? "before" : y > 0.72 ? "after" : "inside") : y < 0.5 ? "before" : "after";
        setDrop({ key, place: where });
        // Hovering a closed folder while dragging opens it, as in Finder.
        if (isFolder(key) && !opened.has(key) && hoverOpen.current?.key !== key) {
          if (hoverOpen.current) clearTimeout(hoverOpen.current.timer);
          hoverOpen.current = { key, timer: window.setTimeout(() => toggle(key, true), 650) };
        }
      },
      onDragLeave: (e: React.DragEvent<HTMLElement>) => {
        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
        setDrop(undefined);
        setFileDrop(undefined);
        if (hoverOpen.current) clearTimeout(hoverOpen.current.timer);
        hoverOpen.current = null;
        other("onDragLeave", e);
      },
      onDrop: (e: React.DragEvent<HTMLElement>) => {
        if (files.onDrop(e)) return;
        const moving = e.dataTransfer.getData(NODE_DRAG_TYPE);
        if (!moving) return other("onDrop", e);
        e.preventDefault();
        e.stopPropagation();
        const where = drop?.place ?? "after";
        setDrop(undefined);
        if (moving !== key) place([moving], key, where);
      },
    };
  };

  // ── Selection and the keyboard ──
  const rowEls = () => [...(tree$.current?.querySelectorAll<HTMLElement>("[data-tree-key]") ?? [])];
  const order = () => rowEls().map((el) => el.dataset.treeKey!);
  const focusRow = (key: string | undefined) => {
    if (!key) return;
    setFocusKey(key);
    requestAnimationFrame(() => {
      const el = rowEls().find((r) => r.dataset.treeKey === key);
      el?.focus({ preventScroll: true });
      el?.scrollIntoView({ block: "nearest" });
    });
  };
  const choose = (keys: string[], focus?: string) => {
    setSelected(keys);
    if (focus) focusRow(focus);
  };
  // What is selected here is what the inspector, ⌘K and the item shortcuts act on: told once
  // per selection made here. The listing changing (a note saved, a canvas added) is not a new
  // selection, so it doesn't take the shared one back from a list selected since (the library's).
  // A selection whose rows aren't listed yet is told when they are.
  const toldSelection = useRef<string[]>(undefined);
  useEffect(() => {
    if (toldSelection.current === selected) return;
    const items = selected.flatMap((k) => {
      const entry = byKey.get(k);
      return entry && isItem(entry) ? [{ kind: entry.kind as "note", id: entry.id, title: entry.title }] : [];
    });
    if (!items.length) return;
    toldSelection.current = selected;
    selectItems(items);
  }, [selected, byKey]);
  const keepFocus = (key: string) => {
    void shellUi.focus("shell");
    // The row it was about is the selection (a renamed file's row has a new key).
    setSelected((now) => (now.includes(key) ? now : [key]));
    // Once, now: a later focus elsewhere (a click into the note that opened) is the user's.
    focusRow(key);
  };

  const openEntry = (entry: WorkspaceEntry, how: { keepFocus?: boolean; beside?: boolean; focusContent?: boolean } = {}) => {
    if (how.beside && entry.kind === "weblink") {
      const link = weblink(entry.id);
      if (link && workspaceId) void webLinks()?.open(workspaceId, link, { beside: true, fromViewId: shellContext().viewId });
    } else if (how.beside) openItemAt({ kind: entry.kind as "note", id: entry.id }, "split", entry.title, workspaceId, invoke);
    else if (entry.kind === "file" && workspaceId) {
      // A filed document opens through Files, or straight in its editor while Files is off.
      const linked = seam<FilesItems>(FILES_ITEMS), path = files.get(entry.id)?.absPath;
      if (linked) void linked.open(invoke, workspaceId, entry.id, entry.title);
      else if (path) void openDocumentFile(path, workspaceId);
    }
    else onOpen(entry);
    if (how.focusContent) setTimeout(() => void shellUi.focus("content"), 60);
    else if (how.keepFocus) keepFocus(entry.key);
  };
  const open = (key: string, how: { keepFocus: boolean; beside: boolean; focusContent?: boolean }) => {
    if (isLinkedKey(key)) return linkedRows.current?.open(key, how);
    if (isFolder(key)) return toggle(key, true);
    const entry = byKey.get(key);
    if (entry) openEntry(entry, how);
  };

  const canRename = (key: string) => (isLinkedKey(key) ? !!linkedRows.current?.canRename(key) : isFolder(key) || ["note", "canvas", "file", "weblink"].includes(byKey.get(key)?.kind ?? ""));
  const startRename = (key: string | undefined) => {
    if (!key) return;
    if (canRename(key)) setRenaming(key);
    else if (byKey.get(key)?.kind === "record") toast("Rename a page from its title");
  };
  /** Renames a row here; throws when it can't (a file name taken meanwhile). */
  const rename = async (key: string, next: string) => {
    if (!workspaceId) return;
    if (isFolder(key)) return save(renameFolder(layout, key, next));
    const entry = byKey.get(key);
    if (!entry) return;
    if (entry.kind === "note") {
      const note = await libraryAction("note.get", { id: entry.id, workspaceId });
      if (!note) throw Error("This note no longer exists.");
      await libraryAction("note.save", { id: entry.id, sourceId: note.sourceId ?? null, title: next, body: note.body, workspaceId });
      notesChanged();
    } else if (entry.kind === "canvas") {
      await canvasItems()?.rename(workspaceId, entry.id, next);
    } else if (entry.kind === "weblink") {
      await webLinks()?.rename(workspaceId, entry.id, next);
    } else if (entry.kind === "file") {
      const file = files.get(entry.id);
      if (!file) return;
      await shellUi.renameFile(workspaceId, file.absPath, next);
      readFiles([entry.id]);
    }
  };
  const siblingsOf = (key: string) => {
    const parent = parentOf(shown, key) ?? ROOT;
    return (shown.get(parent) ?? []).filter((k) => k !== key && isFolder(k) === isFolder(key)).map(label);
  };
  const checkName = (key: string) => (next: string) => nameProblem(next, { siblings: siblingsOf(key), isFile: isFileKey(key), unique: isFolder(key) || isFileKey(key) });

  /** ⌘⌫: notes are deleted (Undo brings them back), canvases too (Undo saves them again),
   *  folders go (their items move up), filed documents leave the folder (the file stays). */
  const trash = async (keys: string[]) => {
    if (!workspaceId) return;
    const linked = keys.filter(isLinkedKey);
    if (linked.length) linkedRows.current?.trash(linked);
    const own = keys.filter((k) => !isLinkedKey(k));
    const folders = own.filter(isFolder);
    const filedDocs = own.filter(isFileKey);
    const notes = own.filter((k) => byKey.get(k)?.kind === "note").map((k) => byKey.get(k)!);
    const canvases = own.filter((k) => byKey.get(k)?.kind === "canvas").map((k) => byKey.get(k)!);
    const pages = own.filter((k) => byKey.get(k)?.kind === "record");
    const links = own.filter((k) => byKey.get(k)?.kind === "weblink").map((k) => byKey.get(k)!);
    if (pages.length && pages.length === own.length) return toast(pages.length === 1 ? "Delete a page from the page itself" : "Delete pages from the pages themselves");
    if (folders.length || filedDocs.length) {
      const before = layout;
      let next = layout;
      for (const key of folders) next = removeFolder(next, buildTree(next, entries.map((e) => e.key)), key);
      if (filedDocs.length) next = { ...next, children: Object.fromEntries(Object.entries(next.children).map(([k, list]) => [k, list.filter((c) => !filedDocs.includes(c))])) };
      const what = folders.length && !filedDocs.length ? (folders.length === 1 ? `the folder ${label(folders[0])}; its items moved up` : `${folders.length} folders; their items moved up`) : filedDocs.length === 1 && !folders.length ? `“${label(filedDocs[0])}” from the folder (the file stays in Documents)` : `${folders.length + filedDocs.length} items`;
      save(next, before, `Removed ${what}`);
    }
    // Canvases are org.key.canvas's (its seam); it answers how to save them again.
    const restoreCanvases = canvases.length ? await canvasItems()?.remove(workspaceId, canvases.map((c) => c.id)) : undefined;
    // Linked web projects leave the workspace (the project itself stays where it lives).
    const restoreLinks = links.length ? await webLinks()?.remove(workspaceId, links.map((l) => l.id)) : undefined;
    for (const n of notes) await libraryAction("note.delete", { id: n.id, workspaceId });
    if (notes.length) notesChanged();
    if (links.length && !notes.length && !canvases.length) toast(links.length === 1 ? `Removed “${links[0].title}” (the project stays on its site)` : `Removed ${links.length} linked projects`, () => void restoreLinks?.());
    const gone = [...notes, ...canvases, ...(notes.length || canvases.length ? links : [])];
    if (gone.length)
      toast(gone.length === 1 ? `Deleted “${gone[0].title}”` : `Deleted ${gone.length} items`, async () => {
        await restoreLinks?.();
        // Deleting a note is a step of the library's journal; a canvas is saved again as it was.
        for (let i = 0; i < notes.length; i++) await libraryAction("history.undo", { workspaceId });
        await restoreCanvases?.();
        notesChanged();
      });
    const remaining = order().filter((k) => !keys.includes(k));
    setSelected([]);
    if (focusKey && keys.includes(focusKey)) setFocusKey(remaining[Math.min(order().indexOf(focusKey), remaining.length - 1)]);
  };

  /** ⌘D: a copy beside each note, canvas or filed document (“… copy”); ⌘V of copied items puts the copies `into` a folder. */
  const duplicate = async (keys: string[], into?: string) => {
    if (!workspaceId) return;
    const linked = keys.filter(isLinkedKey);
    if (linked.length) linkedRows.current?.duplicate(linked);
    let made = 0;
    for (const key of keys.filter((k) => !isLinkedKey(k))) {
      const entry = byKey.get(key);
      const folder = into ?? parentOf(shown, key) ?? ROOT;
      const after = into ? undefined : key;
      if (entry?.kind === "note") {
        const note = await libraryAction("note.get", { id: entry.id, workspaceId });
        if (!note) throw Error("This note no longer exists.");
        const copy = await libraryAction("note.save", { id: null, sourceId: null, title: `${entry.title} copy`, body: note.body, workspaceId });
        fileInto(folder, [`note:${copy.id}`], after);
        made++;
      } else if (entry?.kind === "canvas") {
        const items = canvasItems();
        if (!items) continue;
        const copy = await items.duplicate(workspaceId, entry.id, `${entry.title} copy`);
        fileInto(folder, [`canvas:${copy.id}`], after);
        made++;
      } else if (entry?.kind === "file") {
        const file = files.get(entry.id);
        if (!file) continue;
        const [copy] = await shellUi.duplicateFiles(workspaceId, [file.absPath]);
        const found = copy ? await libraryAction("library.document.file", { workspaceId, path: copy }).catch(() => null) : null;
        if (found?.id) {
          setFiles((now) => new Map(now).set(found.id!, found as LinkedFile));
          if (folder !== ROOT) fileInto(folder, [`file:${found.id}`], after);
        }
        made++;
      } else if (entry || isFolder(key)) toast(isFolder(key) ? "Folders can’t be duplicated yet" : entry?.kind === "weblink" ? "Linked projects can’t be duplicated" : "Pages can’t be duplicated yet");
    }
    if (made) {
      notesChanged();
      window.dispatchEvent(new Event("key:canvases-changed"));
    }
  };

  /** Where ⌘V puts documents, and the folder here they are filed into. */
  const pasteTarget = (key?: string): { target: FileTarget; folder: string } =>
    key && isLinkedKey(key) ? { target: linkedRows.current?.target(key) ?? {}, folder: ROOT } : { target: {}, folder: folderAt(key) };
  const paste = async (data: DataTransfer | null) => {
    if (!workspaceId) return;
    const key = focusKey;
    const text = data?.getData("text/plain") ?? "";
    // Items this section copied: a duplicate of each in the folder.
    if (clip.current && clip.current.text === text) {
      const listed = new Set(entries.map((e) => e.key));
      return duplicate(clip.current.keys.filter((k) => listed.has(k)), folderAt(key));
    }
    // Files copied in Finder (or here): documents are copied in.
    const pasted = [...(data?.files ?? [])].map((f) => bridge().pathForFile(f)).filter(Boolean);
    const paths = pasted.length ? pasted : (await shellUi.clipboardFiles()).files;
    if (!paths.length) return;
    const { target, folder } = pasteTarget(key);
    const result = await addDocuments(workspaceId, paths, target, { tracked: "copy", open: false });
    if (result?.unsupported.length && !result.added.length) toast("Key pastes Word, OpenDocument, RTF and PowerPoint files here");
    filed(folder, result);
  };
  const copy = (e: React.ClipboardEvent) => {
    const keys = selected.length ? selected : focusKey ? [focusKey] : [];
    if (!keys.length) return;
    e.preventDefault();
    const linked = keys.filter(isLinkedKey);
    const docs = keys.filter(isFileKey).map((k) => files.get(k.slice(5))?.absPath).filter((p): p is string => !!p);
    const paths = [...(linkedRows.current?.paths(linked) ?? []), ...docs];
    if (paths.length) {
      // Files go on the clipboard as Finder's, to paste here or in Finder.
      clip.current = undefined;
      void shellUi.copyFiles(paths);
      return toast(paths.length === 1 ? `Copied “${paths[0].split("/").pop()}”` : `Copied ${paths.length} files`);
    }
    const items = keys.flatMap((k) => (byKey.get(k) ? [byKey.get(k)!] : []));
    if (!items.length) return;
    const text = items.map((i) => `key://${i.kind}/${i.id}`).join("\n");
    e.clipboardData.setData("text/plain", text);
    e.clipboardData.setData("text/html", items.map((i) => `<a href="key://${i.kind}/${i.id}">${i.title.replace(/[<&]/g, (c) => (c === "<" ? "&lt;" : "&amp;"))}</a>`).join(", "));
    clip.current = { keys: items.map((i) => i.key), text };
    toast(items.length === 1 ? `Copied “${items[0].title}”` : `Copied ${items.length} items`);
  };

  useNavigation(tree$, { perform(intent) {
    const target = (tree$.current?.contains(document.activeElement) ? document.activeElement : tree$.current) as HTMLElement | null;
    if (!target) return false;
    if (intent.type === "move") return sendNavigationKey(target, ({ up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight" })[intent.direction], { count: intent.count, shiftKey: intent.extend });
    if (intent.type === "edge") return sendNavigationKey(target, intent.end ? "End" : "Home", { shiftKey: intent.extend });
    if (intent.type === "open") return sendNavigationKey(target, "Enter", { command: true });
    if (intent.type === "escape") return sendNavigationKey(target, "Escape");
    if (intent.type === "operator" && intent.operator === "delete") return sendNavigationKey(target, "Backspace", { command: true });
    if (intent.type === "search") { window.dispatchEvent(new CustomEvent("key:command", { detail: "search" })); return true; }
    return false;
  } });

  const onTreeKey = (e: React.KeyboardEvent<HTMLElement>) => {
    if (renaming || (e.target as HTMLElement).closest("input, textarea, [contenteditable='true']")) return;
    const command = treeCommand(e.nativeEvent);
    if (!command) return;
    const rows = order();
    const current = (e.target as HTMLElement).closest<HTMLElement>("[data-tree-key]")?.dataset.treeKey ?? focusKey ?? rows[0];
    if (!current) return;
    const at = rows.indexOf(current);
    const targets = selected.includes(current) ? selected : [current];
    const moveTo = (key: string | undefined, extend: boolean) => {
      if (!key) return;
      if (extend) choose(rangeOf(rows, anchor.current ?? current, key), key);
      else {
        anchor.current = key;
        choose([key], key);
      }
    };
    const el = rowEls()[at];
    switch (command.type) {
      case "move":
        moveTo(rows[Math.max(0, Math.min(rows.length - 1, at + command.delta * ((e.nativeEvent as KeyboardEvent & { navigationCount?: number }).navigationCount ?? 1)))], command.extend);
        break;
      case "edge":
        moveTo(command.end ? rows.at(-1) : rows[0], command.extend);
        break;
      case "expand":
        if (el?.getAttribute("aria-expanded") === "false") (isLinkedKey(current) ? linkedRows.current?.toggle(current, true) : toggle(current, true));
        else if (el?.getAttribute("aria-expanded") === "true") {
          const level = Number(el.getAttribute("aria-level"));
          const next = rowEls()[at + 1];
          if (next && Number(next.getAttribute("aria-level")) > level) moveTo(next.dataset.treeKey, false);
        }
        break;
      case "collapse":
        if (el?.getAttribute("aria-expanded") === "true") (isLinkedKey(current) ? linkedRows.current?.toggle(current, false) : toggle(current, false));
        else moveTo(el?.parentElement?.closest<HTMLElement>("[data-tree-key]")?.dataset.treeKey, false);
        break;
      case "rename":
        startRename(current);
        break;
      case "open":
        for (const key of command.keepFocus ? [current] : targets) open(key, { keepFocus: command.keepFocus, beside: command.beside, focusContent: !command.keepFocus });
        break;
      case "trash":
        void trash(targets).catch((err) => toast(String(err).replace(/^Error: /, "")));
        break;
      case "duplicate":
        void duplicate(targets).catch((err) => toast(String(err).replace(/^Error: /, "")));
        break;
      case "newNote":
        void newNoteIn(folderAt(current));
        break;
      case "selectAll":
        choose(rows);
        break;
      case "clear":
        if (!selected.length) return;
        setSelected([]);
        break;
      case "type": {
        const now = Date.now();
        typed.current = { text: now - typed.current.at < TYPE_AHEAD_MS ? typed.current.text + command.text : command.text, at: now };
        const labels = rowEls().map((r) => r.dataset.treeLabel ?? "");
        const found = typeAhead(labels, at, typed.current.text);
        if (found >= 0) moveTo(rows[found], false);
        break;
      }
    }
    e.preventDefault();
    e.stopPropagation();
  };
  // ⌘D comes from the menu bar (its Save Page to Library shortcut) when the sidebar has the keys.
  useEffect(
    () =>
      bridge().on("command", (name) => {
        if (name !== "duplicate" || !tree$.current?.contains(document.activeElement)) return;
        const keys = selected.length ? selected : focusKey ? [focusKey] : [];
        void duplicate(keys).catch((err) => toast(String(err).replace(/^Error: /, "")));
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selected, focusKey, byKey, shown],
  );

  const host: TreeHost = {
    selected: new Set(selected),
    focusKey,
    renaming,
    setRenaming,
    rowProps: (key, text) => ({
      "data-tree-key": key,
      "data-tree-label": text,
      tabIndex: focusKey === key ? 0 : -1,
      "aria-selected": selected.includes(key),
      onFocus: (e: React.FocusEvent) => {
        if (e.target === e.currentTarget && focusKey !== key) setFocusKey(key);
      },
    }),
    press: (key, e) => {
      const next = clickSelection(order(), selected, anchor.current, key, { meta: e.metaKey || e.ctrlKey, shift: e.shiftKey });
      anchor.current = next.anchor;
      setSelected(next.selected);
      setFocusKey(key);
      return !(e.metaKey || e.ctrlKey || e.shiftKey);
    },
    register: (rows) => void (linkedRows.current = rows),
    keepFocus,
  };

  /** A row's menu: its own commands with their shortcuts, then every item's. */
  const rowMenu = (key: string, point: { x: number; y: number }) => {
    if (!selected.includes(key)) {
      anchor.current = key;
      setSelected([key]);
    }
    setFocusKey(key);
    const keys = selected.includes(key) ? selected : [key];
    const entry = byKey.get(key);
    const own: (MenuEntry | "-")[] = isFolder(key)
      ? [
          ...(onNewNote ? [{ label: "New note here", icon: "note" as const, shortcut: SHORTCUTS.newNote, run: () => void newNoteIn(key) }] : []),
          { label: "New folder inside", icon: "folder", run: () => newFolder(key) },
          { label: "Rename", icon: "pen", shortcut: SHORTCUTS.rename, run: () => setRenaming(key) },
          ...(parentOf(shown, key) !== ROOT ? [{ label: "Move to top level", icon: "arrowRight" as const, run: () => place([key], null, "after") }] : []),
          "-",
          { label: "Remove folder", icon: "trash", shortcut: SHORTCUTS.trash, run: () => deleteFolders(keys.filter(isFolder)) },
        ]
      : [
          ...(entry && canRename(key) ? [{ label: "Rename", icon: "pen" as const, shortcut: SHORTCUTS.rename, run: () => setRenaming(key) }] : []),
          ...(entry && entry.kind !== "record" && entry.kind !== "weblink" ? [{ label: "Duplicate", icon: "duplicate" as const, shortcut: SHORTCUTS.duplicate, run: () => void duplicate(keys) }] : []),
          ...(entry?.kind === "weblink" ? weblinkMenu(entry) : []),
          ...(entry?.kind === "file"
            ? [{ label: "Remove from folder", icon: "remove" as const, shortcut: SHORTCUTS.trash, run: () => void trash(keys) }]
            : entry && entry.kind !== "record"
              ? [{ label: keys.length > 1 ? `Delete ${keys.length} items` : entry.kind === "weblink" ? "Remove from workspace" : "Delete", icon: "trash" as const, shortcut: SHORTCUTS.trash, run: () => void trash(keys) }]
              : []),
        ];
    if (isFolder(key) || (entry && !isItem(entry))) return showMenu({ ...point, entries: own });
    const items = keys.flatMap((k) => { const e = byKey.get(k); return e && isItem(e) ? [{ item: { kind: e.kind as "note", id: e.id }, title: e.title }] : []; });
    // The common menu's own delete is replaced by the row's (with its shortcut and Undo).
    const common = itemMenuEntries(items, own).filter((m) => m === "-" || !(m.icon === "trash" && !own.includes(m)));
    showMenu({ ...point, entries: common.filter((m, i, all) => m !== "-" || (i > 0 && all[i - 1] !== "-" && i < all.length - 1)) });
  };

  const row = (key: string, depth: number): ReactNode => {
    if (!visible(key)) return null;
    const isSelected = selected.includes(key);
    if (isFolder(key)) {
      const open = opened.has(key) || view.filter !== "all";
      const kids = shown.get(key) ?? [];
      const name = label(key);
      return (
        <div key={key} role="treeitem" aria-level={depth + 1} aria-expanded={open} {...host.rowProps(key, name)}>
          <div
            className="kx-tree-row kx-folder-row"
            data-selected={isSelected || undefined}
            style={{ paddingLeft: indent(depth) }}
            {...dragProps(key, depth)}
            {...dropProps(key)}
            onContextMenu={(e) => {
              e.preventDefault();
              rowMenu(key, { x: e.clientX, y: e.clientY });
            }}
          >
            <button className="kx-tree-disclosure" tabIndex={-1} aria-label={open ? `Collapse ${name}` : `Expand ${name}`} onClick={() => toggle(key)}>
              <Icon name="chevronRight" size={10} style={{ transform: open ? "rotate(90deg)" : undefined }} />
            </button>
            {renaming === key ? (
              <>
                <Icon name="folder" />
                <RenameField initial={name} label="Folder name" check={checkName(key)} commit={(next) => rename(key, next)} onDone={() => (setRenaming(undefined), focusRow(key))} />
              </>
            ) : (
              <button
                className="kx-tree-label"
                tabIndex={-1}
                title={`${name} · Return to rename, drag to move`}
                onClick={(e) => {
                  if (host.press(key, e) && e.detail < 2) toggle(key);
                  focusRow(key);
                }}
              >
                <Icon name="folder" />
                <span>{name}</span>
                <small>{kids.filter((k) => !isFolder(k)).length || ""}</small>
              </button>
            )}
            {renaming !== key && (
              <span className="kx-tree-actions">
                <button tabIndex={-1} aria-label={`More for ${name}`} title="More" onClick={(e) => rowMenu(key, { x: e.currentTarget.getBoundingClientRect().left, y: e.currentTarget.getBoundingClientRect().bottom + 4 })}>
                  <Icon name="more" size={11} />
                </button>
              </span>
            )}
          </div>
          {open && (
            <div role="group">
              {kids.map((k) => row(k, depth + 1))}
              {!kids.length && (
                <p className="key-sidebar-hint kx-folder-empty" style={{ paddingLeft: `calc(${indent(depth + 1)} + 12px)` }}>
                  Drag items or documents here
                </p>
              )}
            </div>
          )}
        </div>
      );
    }
    const entry = byKey.get(key);
    if (!entry) return null;
    const fallback = entry.kind === "record" || entry.kind === "file" || entry.kind === "weblink" ? undefined : itemDrop(entry);
    return (
      <div key={key} role="treeitem" aria-level={depth + 1} {...host.rowProps(key, entry.title)}>
        {renaming === key ? (
          <div className="kx-nav-item kx-workspace-item kx-renaming" style={{ paddingLeft: `calc(${indent(depth)} + 12px)` }}>
            <Icon name={entry.icon} />
            <RenameField
              initial={entry.title}
              isFile={entry.kind === "file"}
              label={entry.kind === "file" ? "File name" : "Name"}
              check={checkName(key)}
              commit={(next) => rename(key, next)}
              onDone={() => (setRenaming(undefined), focusRow(key))}
            />
          </div>
        ) : (
          <button
            className="kx-nav-item kx-workspace-item"
            tabIndex={-1}
            data-selected={isSelected || undefined}
            aria-current={currentKey === key ? "page" : undefined}
            style={{ paddingLeft: `calc(${indent(depth)} + 12px)` }}
            title={entry.title}
            onClick={(e) => {
              // A click opens and keeps the keyboard here (VS Code); ⌘ and ⇧ only select.
              if (!host.press(key, e)) return focusRow(key);
              if (e.detail < 2) openEntry(entry, { keepFocus: true });
            }}
            onDoubleClick={() => void shellUi.focus("content")}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              rowMenu(key, { x: e.clientX, y: e.clientY });
            }}
            {...(fallback ?? {})}
            {...(isItem(entry) ? itemAttrs({ kind: entry.kind as "note", id: entry.id, title: entry.title }) : {})}
            {...dragProps(key, depth)}
            {...dropProps(key, fallback)}
          >
            <Icon name={entry.icon} />
            <span>{entry.title}</span>
          </button>
        )}
      </div>
    );
  };

  const top = shown.get(ROOT) ?? [];
  const rootDrop = fileDropProps(ROOT);
  return (
    <section className="kx-workspace-section" aria-label="Workspace items">
      <div className="key-sidebar-section kx-top-section kx-workspace-heading">
        <span className="kx-top-title" title={name}>
          {name}
          {view.filter !== "all" && <small> · {FILTERS.find(([id]) => id === view.filter)?.[1]}</small>}
        </span>
        <button
          aria-label="Show and sort"
          title="Show and sort"
          disabled={!workspaceId}
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            setViewMenu({ x: rect.left, y: rect.bottom + 4 });
          }}
        >
          <Icon name="more" size={13} />
        </button>
        <button aria-label="New folder" title="New folder" disabled={!workspaceId} onClick={() => newFolder()}>
          <Icon name="folder" size={13} />
        </button>
        {createMenu}
      </div>
      {viewMenu && (
        <ContextMenu x={viewMenu.x} y={viewMenu.y} label="Show and sort" onClose={() => setViewMenu(undefined)}>
          {(close) => [
            <div key="h1" className="kx-menu-heading">Show</div>,
            ...FILTERS.map(([id, text]) => (
              <button key={`f${id}`} role="menuitemradio" aria-checked={view.filter === id} onClick={() => (close(), setView({ ...view, filter: id as Filter }))}>
                <Icon name={view.filter === id ? "check" : "filter"} size={13} />
                {text}
              </button>
            )),
            <hr key="r" />,
            <div key="h2" className="kx-menu-heading">Sort</div>,
            ...SORTS.map(([id, text]) => (
              <button key={`s${id}`} role="menuitemradio" aria-checked={view.sort === id} onClick={() => (close(), setView({ ...view, sort: id as Sort }))}>
                <Icon name={view.sort === id ? "check" : "sort"} size={13} />
                {text}
              </button>
            )),
          ]}
        </ContextMenu>
      )}
      <nav
        ref={tree$}
        className="kx-tree kx-workspace-tree"
        role="tree"
        aria-label="Workspace"
        aria-multiselectable
        data-file-drop={fileDrop === "@root" || undefined}
        // Tab reaches the tree once: its focused row, or (before there is one) the tree itself,
        // which hands the focus to its first row.
        tabIndex={focusKey && order().includes(focusKey) ? -1 : 0}
        onFocus={(e) => {
          if (e.target === e.currentTarget) focusRow(order()[0]);
        }}
        onKeyDown={onTreeKey}
        onCopy={(e) => {
          if ((e.target as HTMLElement).closest("input, textarea") || document.getSelection()?.toString()) return;
          copy(e);
        }}
        onPaste={(e) => {
          if ((e.target as HTMLElement).closest("input, textarea")) return;
          e.preventDefault();
          void paste(e.clipboardData).catch((err) => toast(String(err).replace(/^Error: /, "")));
        }}
        onDragOverCapture={rootPassed.capture}
        onDragOver={(e) => {
          rootPassed.took(e);
          void rootDrop.onDragOver(e);
        }}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setFileDrop(undefined)}
        onDrop={(e) => void rootDrop.onDrop(e)}
      >
        {top.map((key) => row(key, 0))}
        {view.filter === "all" && linkedFolders && <linkedFolders.LinkedFolders invoke={invoke} workspaceId={workspaceId} tree={host} />}
        {workspaceId && !entries.length && (
          <EmptyState help="empty.notes-list" icon="note" compact className="kx-notes-empty" action={onNewNote && { label: "New note", icon: "plus", onClick: () => void onNewNote() }} />
        )}
        {workspaceId && view.filter !== "all" && !!entries.length && !top.some(visible) && <p className="key-sidebar-hint">Nothing of this kind yet. Show all in the section’s menu to see everything.</p>}
        {/* The rest of the section takes a row dropped at the end of the top level. */}
        <div className="kx-workspace-end" data-drop={drop?.key === "@end" ? "after" : undefined} {...dropProps(null)} />
      </nav>
    </section>
  );
}

interface RecordItem {
  id: string;
  kind: string;
  documentHash?: string | null;
  title: string;
  body: string;
  properties: Record<string, unknown>;
  revision: number;
  workspaceId?: string;
}
const recordIcon = (r: RecordItem): IconName => (r.kind === "note" ? "note" : r.kind === "database" ? "database" : "doc");
/** Runs a command as the palette and the menus do (a plugin's, here the databases'). */
const runCommand = (id: string) => window.dispatchEvent(new CustomEvent("key:command", { detail: id }));

/** The sidebar's Workspace section: the workspace's notes, canvases, pages and documents, with
 *  the create menu, and items dropped onto a note or canvas row. */
export function WorkspaceSidebar({ cx }: { cx: SidebarContext }) {
  const { invoke, workspaceId, projectId, refreshKey } = cx;
  const content = cx.content as { section?: string; noteId?: string; canvasId?: string; record?: RecordItem } | undefined;
  const fail = cx.fail;
  const task = (work: () => Promise<unknown>) => void work().catch(fail);
  const [createMenu, setCreateMenu] = useState(false);
  useDismiss(createMenu, {
    refs: [],
    inside: (target) => within(target, ".key-create-menu, [aria-label='Create item']"),
    anchor: () => document.querySelector("[aria-label='Create item']"),
    onDismiss: () => setCreateMenu(false),
  });
  const [records, setRecords] = useState<RecordItem[]>([]);
  useEffect(() => {
    let cancelled = false;
    setRecords([]);
    if (!workspaceId) return;
    const load = () =>
      void libraryAction("library.record.list", { workspaceId, projectId: projectId || null, limit: 500, offset: 0 })
        .then((r) => !cancelled && setRecords(r))
        .catch((e) => !cancelled && fail(e));
    load();
    // A database made elsewhere (the palette's New database).
    window.addEventListener("key:records-changed", load);
    return () => {
      cancelled = true;
      window.removeEventListener("key:records-changed", load);
    };
  }, [workspaceId, projectId, refreshKey]);
  // Standalone notes (org.key.notes), listed here and opened as tabs; none while it is off (they
  // stay in the workspace, and in their folders, until it is on again).
  const notesOn = useNotesOn();
  const [notes, setNotes] = useState<Note[]>([]);
  useEffect(() => {
    if (!workspaceId || !notesOn) return setNotes([]);
    const load = () => void libraryAction("note.list", { workspaceId }).then(setNotes).catch(() => setNotes([]));
    load();
    window.addEventListener("key:notes-changed", load);
    return () => window.removeEventListener("key:notes-changed", load);
  }, [invoke, workspaceId, refreshKey, notesOn]);
  // Canvases (org.key.canvas, through its seam), listed under the notes and opened as tabs;
  // none while the plugin is off.
  const canvasSeam = useSeam<CanvasItems>(CANVAS_ITEMS);
  // Linking a folder is org.key.files' (the sidebar's linked folders answer the menu's event).
  const filesOn = !!useSeam<FilesItems>(FILES_ITEMS);
  // New page and New database are org.key.databases'; its pages stay listed while it is off
  // and open to "Databases is turned off" with Turn on Databases.
  const databasesOn = !!useSeam<DatabasePages>("org.key.databases.page");
  // New and Open document: Office's (org.key.office), while it is on.
  const officeOn = !!useSeam<object>("org.key.office.documents");
  // Linked web projects (an Overleaf project): org.key.web's, listed and linked while it is on.
  const linksSeam = useSeam<WebLinksSeam>(WEB_LINKS);
  const [links, setLinks] = useState<WebLink[]>([]);
  const [linkSheet, setLinkSheet] = useState(false);
  useEffect(() => {
    if (!workspaceId || !linksSeam) return setLinks([]);
    const load = () => void linksSeam.list(workspaceId).then(setLinks).catch(() => setLinks([]));
    load();
    window.addEventListener("key:web-links-changed", load);
    return () => window.removeEventListener("key:web-links-changed", load);
  }, [workspaceId, refreshKey, linksSeam]);
  const [canvases, setCanvases] = useState<{ id: string; title: string; updatedAt?: number }[]>([]);
  useEffect(() => {
    if (!workspaceId || !canvasSeam) return setCanvases([]);
    const load = () => void canvasSeam.list(workspaceId).then(setCanvases).catch(() => setCanvases([]));
    load();
    window.addEventListener("key:canvases-changed", load);
    return () => window.removeEventListener("key:canvases-changed", load);
  }, [invoke, workspaceId, refreshKey, canvasSeam]);
  const openNote = (note: Pick<Note, "id" | "title">) => cx.openContent({ section: "note", workspaceId, noteId: note.id, title: note.title });
  const openCanvas = (canvas: { id: string; title: string }) => cx.openContent({ section: "canvas", workspaceId, canvasId: canvas.id, title: canvas.title });
  const newNote = async () => {
    setCreateMenu(false);
    if (!workspaceId) throw Error("Choose a workspace to create a note.");
    const note = await libraryAction("note.save", { id: null, sourceId: null, title: "", body: "", workspaceId });
    notesChanged();
    openNote(note);
    return note;
  };
  const createRecord = (kind: string) => {
    if (kind === "note") return task(newNote);
    setCreateMenu(false);
    if (!workspaceId) return fail("Choose a workspace to create an item.");
    if (kind === "canvas" && canvasSeam)
      return task(async () => {
        openCanvas(await canvasSeam.create(workspaceId));
      });
    if (kind === "database") return runCommand("database.new");
    cx.openContent({ section: "record", workspaceId, projectId, record: { id: "", kind, title: "", body: "", properties: {}, revision: 0 } });
  };
  const selectRecord = (r: RecordItem) => {
    if (r.documentHash) {
      task(() =>
        (window as unknown as { key: { openSource(source: Record<string, unknown>): Promise<void> } }).key.openSource({ documentId: r.documentHash!, documentHash: r.documentHash!, title: r.title, status: "indexed", pageCount: 0, completed: 0, total: 0, workspaceId: r.workspaceId || workspaceId }),
      );
      return;
    }
    if (r.properties?.path && r.properties?.editor) return task(() => shellUi.openRecordFile(r.workspaceId || workspaceId, r.id));
    cx.openContent({ section: "record", workspaceId: r.workspaceId || workspaceId, projectId, record: r });
  };
  // A canvas or note row takes dropped items without being opened.
  const [dropOver, setDropOver] = useState<string>();
  const dropTarget = (target: { kind: "canvas" | "note"; id: string; title: string }) => ({
    "data-drop-over": dropOver === `${target.kind}:${target.id}` || undefined,
    "data-drop-label": target.kind === "canvas" ? `Add to ${target.title}` : `Link in ${target.title} · ⌥ embed · ⌘ cite`,
    onDragOver: (e: React.DragEvent) => {
      if (!hasItemDrag(e.dataTransfer)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      setDropOver(`${target.kind}:${target.id}`);
    },
    onDragLeave: (e: React.DragEvent) => !e.currentTarget.contains(e.relatedTarget as Node) && setDropOver(undefined),
    onDrop: (e: React.DragEvent) => {
      setDropOver(undefined);
      const items = readItemDrag(e.dataTransfer).filter((item) => !(item.kind === target.kind && item.id === target.id));
      if (!items.length || !workspaceId) return;
      e.preventDefault();
      const mode = e.altKey ? "embed" : e.metaKey || items.every((i) => i.anchor?.startsWith("highlight:")) ? "cite" : "link";
      const send = target.kind === "canvas" ? canvasSeam?.send(workspaceId, target.id, items) : sendToNote(invoke, workspaceId, target.id, items, mode);
      if (!send) return;
      void send
        .then((undo) => toast(`${target.kind === "canvas" ? "Added" : mode === "embed" ? "Embedded" : mode === "cite" ? "Cited" : "Linked"} ${describeCount(items)} ${target.kind === "canvas" ? "to" : "in"} ${target.title}`, undo))
        .catch((error) => toast(String(error)));
    },
  });
  // Notes, canvases, pages and documents together.
  const entries: WorkspaceEntry[] = [
    ...notes.map((n): WorkspaceEntry => ({
      key: `note:${n.id}`,
      kind: "note",
      id: n.id,
      title: noteTitle(n),
      icon: "note",
      type: "note",
      updatedAt: n.updatedAt,
      // Dropped into another app, a note is its text.
      text: [n.title && `# ${n.title}`, n.body].filter(Boolean).join("\n\n"),
    })),
    ...canvases.map((c): WorkspaceEntry => ({ key: `canvas:${c.id}`, kind: "canvas", id: c.id, title: c.title || "Untitled canvas", icon: "canvas", type: "canvas", updatedAt: c.updatedAt })),
    ...records
      .filter((r) => r.kind !== "source")
      .map((r): WorkspaceEntry => ({ key: `record:${r.id}`, kind: "record", id: r.id, title: r.title || "Untitled", icon: recordIcon(r), type: r.properties?.editor ? "document" : "page" })),
    ...links.map((l): WorkspaceEntry => ({ key: `weblink:${l.id}`, kind: "weblink", id: l.id, title: l.title, icon: "leaf", type: "document", url: l.url, updatedAt: l.addedAt })),
  ];
  // A linked web project's browser tab names its link (main: OwnedView.link).
  const currentKey = content?.noteId ? `note:${content.noteId}` : content?.canvasId ? `canvas:${content.canvasId}` : content?.section === "weblink" && content.record?.id ? `weblink:${content.record.id}` : content?.record?.id ? `record:${content.record.id}` : undefined;
  return (
    <WorkspaceSection
      invoke={invoke}
      workspaceId={workspaceId}
      name={cx.workspaceName ?? "Workspace"}
      entries={entries}
      currentKey={currentKey}
      onOpen={(entry) =>
        entry.kind === "weblink"
          ? void (workspaceId && linksSeam && links.find((l) => l.id === entry.id) && linksSeam.open(workspaceId, links.find((l) => l.id === entry.id)!).catch(fail))
          : sidebarClick({ kind: entry.kind as "note" | "canvas" | "record", id: entry.id, title: entry.title }, () => {
          if (entry.kind === "note") openNote(entry);
          else if (entry.kind === "canvas") openCanvas(entry);
          else {
            const r = records.find((r) => r.id === entry.id);
            if (r) selectRecord(r);
          }
        })
      }
      itemDrop={(entry) => dropTarget({ kind: entry.kind as "note" | "canvas", id: entry.id, title: entry.title })}
      onNewNote={notesOn ? () => newNote().catch((e) => void fail(e)) : undefined}
      dormant={notesOn && canvasSeam && linksSeam ? undefined : (key) => (!notesOn && key.startsWith("note:")) || (!canvasSeam && key.startsWith("canvas:")) || (!linksSeam && key.startsWith("weblink:"))}
      createMenu={
        <>
          <button disabled={!workspaceId} aria-label="Create item" title="New note, canvas, page, database or document" aria-expanded={createMenu} onClick={() => setCreateMenu(!createMenu)}>
            <Icon name="plus" size={14} />
          </button>
          {createMenu && (
            <div className="key-create-menu">
              {(
                [
                  ["note", "Note", "note"],
                  ["canvas", "Canvas", "canvas"],
                  ["page", "Page", "doc"],
                  ["database", "Database", "database"],
                ] as const
              ).filter(([kind]) => (kind !== "canvas" || !!canvasSeam) && (kind !== "note" || notesOn) && ((kind !== "page" && kind !== "database") || databasesOn)).map(([kind, label, icon]) => (
                <button key={kind} onClick={() => createRecord(kind)}>
                  <Icon name={icon} />
                  New {label.toLowerCase()}
                </button>
              ))}
              {filesOn && (
                <button
                  onClick={() => {
                    setCreateMenu(false);
                    window.dispatchEvent(new Event("key:link-folder"));
                  }}
                >
                  <Icon name="link" />
                  Link a folder…
                </button>
              )}
              {linksSeam && (
                <button
                  onClick={() => {
                    setCreateMenu(false);
                    setLinkSheet(true);
                  }}
                >
                  <Icon name="leaf" />
                  Link an Overleaf project…
                </button>
              )}
              {officeOn && (
                <>
                  <hr />
                  <button
                    onClick={() => {
                      setCreateMenu(false);
                      task(() => shellUi.openDocument({ workspaceId }));
                    }}
                  >
                    <Icon name="fileDoc" />
                    New document
                  </button>
                  <button
                    onClick={() => {
                      setCreateMenu(false);
                      task(() => shellUi.openDocument({ workspaceId, format: "pptx" }));
                    }}
                  >
                    <Icon name="fileSlides" />
                    New presentation
                  </button>
                  <button
                    onClick={() => {
                      setCreateMenu(false);
                      task(() => shellUi.chooseDocument());
                    }}
                  >
                    <Icon name="openFile" />
                    Open a document or presentation…
                  </button>
                </>
              )}
            </div>
          )}
          {linkSheet && linksSeam && workspaceId && <linksSeam.LinkSheet workspaceId={workspaceId} onClose={() => setLinkSheet(false)} />}
        </>
      }
    />
  );
}
