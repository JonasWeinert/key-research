// Linked folders, listed with the workspace's own items: folders elsewhere on the computer
// (a folder icon with a link), each with its files as a tree that loads one level at a time. A folder's menu turns tracking (listed and watched)
// and indexing (searchable) on and off, reveals it in Finder or unlinks it. Files act like
// any other item: hover previews, right-click actions, dragging onto canvases and notes.
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { useCallback, useEffect, useState, type MouseEvent } from "react";
import { openFolderTerminal } from "./folder-terminal";
import { Icon, type IconName } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { openItemAt, toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { itemAttrs, itemMenuEntries, showMenu, type MenuEntry } from "../../../apps/key-office/apps/key/src/renderer/item-ui";
import { bridge, type Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import "./actions";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { ensureFileId, fileShowsAs, linkedEntries, linkedFolders, type LinkedEntries, type LinkedFile, type LinkedFolder } from "./linked-files";
import { isPresentationFile, libraryFiles, libraryItems, type FileTarget } from "./others";
import RenameField from "../../../apps/key-office/apps/key/src/renderer/RenameField";
import { SHORTCUTS, nameProblem, type LinkedRows, type TreeHost } from "../../../apps/key-office/apps/key/src/renderer/tree-keys";
// A Finder drag: the library's (org.key.library.files); nothing is taken while it is unavailable.
const dragHasFiles = (data: DataTransfer) => !!libraryFiles()?.dragHasFiles(data);
const dragDocumentKind = (data: DataTransfer) => libraryFiles()?.dragDocumentKind(data) ?? "none";
const onDragEnded = (listener: () => void) => libraryFiles()?.onDragEnded(listener) ?? (() => {});
import "./linked-folders.css";

/** The sidebar's grid, as in the Workspace section: 2px, then 12px per level. */
const indent = (depth: number) => `min(${2 + depth * 12}px, 40%)`;
const FILE_ICON: Record<string, IconName> = { markdown: "fileMarkdown", text: "doc", pdf: "filePdf", image: "image", other: "file", document: "fileDoc" };
const fileIcon = (file: Pick<LinkedFile, "kind" | "name">) => (isPresentationFile(file.name) ? "fileSlides" : (FILE_ICON[fileShowsAs(file)] ?? "file"));

// Rows in the sidebar tree's keys (tree-keys.ts): "lf:<folder>" a linked folder, "ld:<folder>:<dir>"
// a folder in it, "lfile:<folder>:<path>" a file.
const rootKey = (folderId: string) => `lf:${folderId}`;
const dirKey = (folderId: string, dir: string) => `ld:${folderId}:${dir}`;
const fileKey = (folderId: string, path: string) => `lfile:${folderId}:${path}`;
function parseKey(key: string): { type: "lf" | "ld" | "lfile"; folderId: string; path: string } | undefined {
  const m = /^(lf|ld|lfile):([^:]+)(?::([\s\S]*))?$/.exec(key);
  return m ? { type: m[1] as "lf" | "ld" | "lfile", folderId: m[2], path: m[3] ?? "" } : undefined;
}
/** The open-folder key LinkedFolders stores for a row's key. */
const openKeyOf = (key: string) => {
  const p = parseKey(key);
  return !p ? key : p.type === "lf" ? p.folderId : `${p.folderId}:${p.path}`;
};
const parentDir = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
const errorText = (e: unknown) => String(e instanceof Error ? e.message : e).replace(/^Error: /, "");

const readOpen = (key: string) => {
  try {
    return new Set<string>(JSON.parse(localStorage.getItem(key) || "[]"));
  } catch {
    return new Set<string>();
  }
};

export default function LinkedFolders({ invoke, workspaceId, tree }: { invoke?: Invoke; workspaceId?: string; tree?: TreeHost }) {
  const [folders, setFolders] = useState<LinkedFolder[]>([]);
  const storageKey = `key:linked-open:${workspaceId ?? ""}`;
  const [open, setOpen] = useState(() => readOpen(storageKey));
  /** Bumped when a folder's files change, so open levels re-read. */
  const [generation, setGeneration] = useState(0);
  /** A drag of documents from Finder: the row (folder) it would land in. */
  const [dropAt, setDropAt] = useState<string>();
  useEffect(() => onDragEnded(() => setDropAt(undefined)), []);

  const reload = useCallback(() => {
    if (!invoke || !workspaceId) return setFolders([]);
    void linkedFolders(workspaceId)
      .then(setFolders)
      .catch(() => setFolders([]));
  }, [invoke, workspaceId]);

  useEffect(() => {
    setOpen(readOpen(storageKey));
    reload();
    return bridge().on("linked-folders-changed", (value) => {
      if ((value as { workspaceId?: string })?.workspaceId !== workspaceId) return;
      reload();
      setGeneration((g) => g + 1);
    });
  }, [reload, storageKey]);

  // While a folder is being indexed its count moves; look again now and then.
  const indexing = folders.some((f) => f.indexed && f.pendingFiles > 0);
  useEffect(() => {
    if (!indexing) return;
    const timer = setInterval(reload, 4000);
    return () => clearInterval(timer);
  }, [indexing, reload]);

  const toggle = (key: string, value?: boolean) =>
    setOpen((current) => {
      const next = new Set(current);
      if (value ?? !next.has(key)) next.add(key);
      else next.delete(key);
      localStorage.setItem(storageKey, JSON.stringify([...next]));
      return next;
    });

  const run = async (call: (workspaceId: string) => Promise<LinkedFolder | null | unknown>) => {
    if (!invoke || !workspaceId) return;
    try {
      return (await call(workspaceId)) as LinkedFolder | null;
    } catch (e) {
      toast(String(e).replace(/^Error: /, ""));
    } finally {
      reload();
      setGeneration((g) => g + 1);
    }
  };

  const link = async () => {
    // Choosing shows main's folder dialog, so it stays main's command.
    const folder = await run((workspaceId) => shellUi.linkFolder<LinkedFolder>(workspaceId));
    if (folder) {
      toggle(folder.id, true);
      toast(`Linked “${folder.name}” · ${folder.files} files`);
    }
  };

  // "Link a folder…" from the sidebar's + menu.
  useEffect(() => {
    const onLink = () => void link();
    window.addEventListener("key:link-folder", onLink);
    return () => window.removeEventListener("key:link-folder", onLink);
  });

  // ── The tree's keys for these rows (WorkspaceSection runs them) ──
  const absPath = (folderId: string, path: string) => {
    const folder = folders.find((f) => f.id === folderId);
    return folder ? (path ? `${folder.path.replace(/\/$/, "")}/${path}` : folder.path) : undefined;
  };
  const openFileAt = async (folderId: string, path: string, placement: "tab" | "split" = "tab") => {
    if (!invoke || !workspaceId) return;
    try {
      const file = await libraryAction("library.file.at", { workspaceId, folderId, path });
      openItemAt({ kind: "file", id: file.id }, placement, file.name, workspaceId, invoke);
    } catch (e) {
      toast(errorText(e));
    }
  };
  const trashFiles = async (paths: string[]) => {
    if (!paths.length || !workspaceId) return;
    try {
      await shellUi.trashFiles(workspaceId, paths);
      toast(paths.length === 1 ? `Moved “${paths[0].split("/").pop()}” to the Trash` : `Moved ${paths.length} files to the Trash`, undefined, {
        label: "Show Trash",
        run: () => void shellUi.openPath(`${paths[0].split("/").slice(0, 3).join("/")}/.Trash`),
      });
    } catch (e) {
      toast(errorText(e));
    }
  };
  const duplicateFiles = async (paths: string[]) => {
    if (!paths.length || !workspaceId) return;
    try {
      const copies = await shellUi.duplicateFiles(workspaceId, paths);
      toast(copies.length === 1 ? `Duplicated as “${copies[0].split("/").pop()}”` : `Duplicated ${copies.length} files`);
    } catch (e) {
      toast(errorText(e));
    }
  };
  const target = (key: string): FileTarget => {
    const p = parseKey(key);
    const folder = p && folders.find((f) => f.id === p.folderId);
    if (!p || !folder) return {};
    const dir = p.type === "lfile" ? parentDir(p.path) : p.path;
    return { folderId: folder.id, dir, label: dir ? dir.split("/").pop() : folder.name };
  };
  const rows: LinkedRows = {
    open: (key, how) => {
      const p = parseKey(key);
      if (!p) return;
      if (p.type !== "lfile") return toggle(openKeyOf(key), true);
      void openFileAt(p.folderId, p.path, how.beside ? "split" : "tab").then(() => {
        if (how.keepFocus) tree?.keepFocus(key);
        else void shellUi.focus("content");
      });
    },
    toggle: (key, value) => toggle(openKeyOf(key), value),
    canRename: (key) => parseKey(key)?.type === "lfile" && !folders.find((f) => f.id === parseKey(key)?.folderId)?.missing,
    trash: (keys) => {
      const files = keys.filter((k) => parseKey(k)?.type === "lfile");
      if (files.length < keys.length) toast("Linked folders stay where they are: unlink one from its menu");
      void trashFiles(files.map((k) => absPath(parseKey(k)!.folderId, parseKey(k)!.path)).filter((p): p is string => !!p));
    },
    duplicate: (keys) => void duplicateFiles(keys.filter((k) => parseKey(k)?.type === "lfile").map((k) => absPath(parseKey(k)!.folderId, parseKey(k)!.path)).filter((p): p is string => !!p)),
    paths: (keys) => keys.map((k) => parseKey(k)).flatMap((p) => (p ? [absPath(p.folderId, p.path)].filter((x): x is string => !!x) : [])),
    target,
  };
  useEffect(() => {
    tree?.register(rows);
    return () => tree?.register(undefined);
  });

  /** A row that takes documents from Finder: copied into that folder (workspace-files.ts). */
  const dropProps = (key: string) => ({
    onDragOver: (e: React.DragEvent<HTMLElement>) => {
      if (!workspaceId || !dragHasFiles(e.dataTransfer) || dragDocumentKind(e.dataTransfer) === "none") return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "copy";
      setDropAt(key);
    },
    onDragLeave: (e: React.DragEvent<HTMLElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropAt((at) => (at === key ? undefined : at));
    },
    onDrop: (e: React.DragEvent<HTMLElement>) => {
      if (!invoke || !workspaceId || !dragHasFiles(e.dataTransfer) || dragDocumentKind(e.dataTransfer) === "none") return;
      e.preventDefault();
      e.stopPropagation();
      setDropAt(undefined);
      toggle(openKeyOf(key), true);
      void libraryFiles()?.dropFiles(invoke, workspaceId, e.dataTransfer, target(key), { alwaysAsk: e.altKey });
    },
  });
  const context = { invoke: invoke!, workspaceId: workspaceId!, open, toggle, generation, tree, dropAt, dropProps, openFileAt, trashFiles, duplicateFiles, absPath };

  const folderMenu = (folder: LinkedFolder, e: MouseEvent) => {
    e.preventDefault();
    const entries: (MenuEntry | "-")[] = [
      {
        label: folder.tracked ? "Tracked: listed and watched" : "Track changes",
        icon: folder.tracked ? "check" : "activity",
        run: () => void run((workspaceId) => libraryAction("library.folder.set", { workspaceId, id: folder.id, tracked: !folder.tracked })),
      },
      {
        label: folder.indexed ? "Indexed for search" : "Index for search",
        icon: folder.indexed ? "check" : "indexing",
        run: () => void run((workspaceId) => libraryAction("library.folder.set", { workspaceId, id: folder.id, indexed: !folder.indexed })),
      },
      "-",
      { label: "Paste documents", icon: "paste", shortcut: SHORTCUTS.paste, run: () => document.execCommand("paste") },
      { label: "Open terminal here", icon: "terminal", disabled: folder.missing, run: () => void openFolderTerminal(workspaceId!, folder.id, "", `Terminal · ${folder.name}`) },
      { label: "Reveal in Finder", icon: "reveal", run: () => void shellUi.revealPath(folder.path) },
      {
        label: "Unlink folder…",
        icon: "remove",
        run: () => {
          if (window.confirm(`Unlink “${folder.name}”? Its files stay where they are; links to them in notes and canvases will show as missing.`))
            void run((workspaceId) => libraryAction("library.folder.unlink", { workspaceId, id: folder.id }));
        },
      },
    ];
    showMenu({ x: e.clientX, y: e.clientY, entries });
  };

  if (!workspaceId) return null;
  return (
    <>
      {folders.map((folder) => {
        const expanded = open.has(folder.id);
        const key = rootKey(folder.id);
        const status = folder.missing ? "Not connected" : folder.indexed && folder.pendingFiles > 0 ? `Indexing ${folder.pendingFiles}` : folder.tracked ? String(folder.files || "") : "";
        return (
          <div key={folder.id} role="treeitem" aria-expanded={expanded} aria-level={1} data-folder-id={folder.id} {...(tree?.rowProps(key, folder.name) ?? {})}>
            <div
              className="kx-tree-row"
              style={{ paddingLeft: indent(0) }}
              data-missing={folder.missing || undefined}
              data-selected={tree?.selected.has(key) || undefined}
              data-drop={dropAt === key ? "inside" : undefined}
              onContextMenu={(e) => folderMenu(folder, e)}
              {...(folder.missing ? {} : dropProps(key))}
            >
              <button className="kx-tree-disclosure" aria-label={expanded ? `Collapse ${folder.name}` : `Expand ${folder.name}`} tabIndex={-1} onClick={() => toggle(folder.id)}>
                <Icon name="chevronRight" size={10} style={{ transform: expanded ? "rotate(90deg)" : undefined }} />
              </button>
              <button
                className="kx-tree-label"
                tabIndex={tree ? -1 : undefined}
                onClick={(e) => {
                  if ((!tree || tree.press(key, e)) && e.detail < 2) toggle(folder.id);
                }}
                onKeyDown={(e) => {
                  // Without the tree's keys (a page of its own), the arrows still open and close it.
                  if (tree) return;
                  if (e.key === "ArrowRight") toggle(folder.id, true);
                  else if (e.key === "ArrowLeft") toggle(folder.id, false);
                  else return;
                  e.preventDefault();
                }}
                title={`${folder.path}${folder.missing ? " · not available (an unmounted drive?)" : ""}${folder.indexed ? " · searchable" : folder.tracked ? "" : " · not tracked"}`}
              >
                <span className="kx-linked-icon">
                  <Icon name="folder" />
                  <Icon name="link" size={9} />
                </span>
                <span>{folder.name}</span>
                {folder.indexed && <Icon name="search" size={10} className="kx-linked-badge" aria-label="Searchable" />}
                <small title={folder.missing ? "Key cannot find this folder. If it is on an external or network drive, connect it and Key picks it up again; if it moved, use Locate in its menu." : undefined}>{status}</small>
              </button>
              <span className="kx-tree-actions">
                <button
                  tabIndex={-1}
                  aria-label={`More for ${folder.name}`}
                  title="More"
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    folderMenu(folder, { preventDefault() {}, clientX: rect.left, clientY: rect.bottom + 4 } as MouseEvent);
                  }}
                >
                  <Icon name="more" size={11} />
                </button>
              </span>
            </div>
            {expanded && <Level {...context} folder={folder} dir="" depth={1} />}
          </div>
        );
      })}
    </>
  );
}

type LevelContext = {
  invoke: Invoke;
  workspaceId: string;
  open: Set<string>;
  toggle: (key: string, value?: boolean) => void;
  generation: number;
  tree?: TreeHost;
  dropAt?: string;
  dropProps: (key: string) => Record<string, unknown>;
  openFileAt: (folderId: string, path: string, placement?: "tab" | "split") => Promise<void>;
  trashFiles: (paths: string[]) => Promise<void>;
  duplicateFiles: (paths: string[]) => Promise<void>;
  absPath: (folderId: string, path: string) => string | undefined;
};

function Level(props: LevelContext & { folder: LinkedFolder; dir: string; depth: number }) {
  const { invoke, workspaceId, folder, dir, depth, open, toggle, generation, tree, dropAt, dropProps } = props;
  const [entries, setEntries] = useState<LinkedEntries>();
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    void linkedEntries(workspaceId, folder.id, dir)
      .then((found) => {
        if (!current) return;
        setEntries(found);
        setError("");
      })
      .catch((e) => current && setError(String(e).replace(/^Error: /, "")));
    return () => {
      current = false;
    };
  }, [invoke, workspaceId, folder.id, folder.tracked, dir, generation]);

  if (error) return <p className="key-sidebar-hint kx-tree-hint" style={{ paddingLeft: indent(depth) }}>{folder.missing ? "The folder is not available." : error}</p>;
  if (!entries) return null;
  if (!entries.dirs.length && !entries.files.length)
    return <p className="key-sidebar-hint kx-tree-hint" style={{ paddingLeft: indent(depth) }}>{folder.missing ? "The folder is not available." : "Empty"}</p>;
  const names = [...entries.dirs.map((d) => d.name), ...entries.files.map((f) => f.name)];
  return (
    <div role="group">
      {entries.dirs.map((sub) => {
        const openKey = `${folder.id}:${sub.path}`;
        const key = dirKey(folder.id, sub.path);
        const expanded = open.has(openKey);
        return (
          <div key={sub.path} role="treeitem" aria-expanded={expanded} aria-level={depth + 1} {...(tree?.rowProps(key, sub.name) ?? {})}>
            <div className="kx-tree-row" style={{ paddingLeft: indent(depth) }} data-selected={tree?.selected.has(key) || undefined} data-drop={dropAt === key ? "inside" : undefined} {...dropProps(key)} onContextMenu={event => { event.preventDefault(); showMenu({ x: event.clientX, y: event.clientY, entries: [{ label: "Open terminal here", icon: "terminal", disabled: folder.missing, run: () => void openFolderTerminal(workspaceId, folder.id, sub.path, `Terminal · ${sub.name}`) }] }); }}>
              <button className="kx-tree-disclosure" tabIndex={-1} aria-label={expanded ? `Collapse ${sub.name}` : `Expand ${sub.name}`} onClick={() => toggle(openKey)}>
                <Icon name="chevronRight" size={10} style={{ transform: expanded ? "rotate(90deg)" : undefined }} />
              </button>
              <button
                className="kx-tree-label"
                tabIndex={tree ? -1 : undefined}
                onClick={(e) => {
                  if ((!tree || tree.press(key, e)) && e.detail < 2) toggle(openKey);
                }}
                title={sub.path}
              >
                <Icon name="folder" />
                <span>{sub.name}</span>
              </button>
            </div>
            {expanded && <Level {...props} dir={sub.path} depth={depth + 1} />}
          </div>
        );
      })}
      {entries.files.map((file) => (
        <FileRow key={file.path} {...props} file={file} siblings={names.filter((n) => n !== file.name)} />
      ))}
      {entries.truncated && <p className="key-sidebar-hint kx-tree-hint" style={{ paddingLeft: indent(depth) }}>Showing the first 5,000 files.</p>}
    </div>
  );
}

function FileRow({ invoke, workspaceId, folder, depth, tree, file, siblings, openFileAt, trashFiles, duplicateFiles, dropAt, dropProps }: LevelContext & { folder: LinkedFolder; depth: number; file: LinkedFile; siblings: string[] }) {
  const item = file.id ? { kind: "file" as const, id: file.id, title: file.name } : undefined;
  const shows = fileShowsAs(file);
  const key = fileKey(folder.id, file.path);
  const renaming = tree?.renaming === key;
  const openFile = (placement: "tab" | "split" = "tab") => openFileAt(folder.id, file.path, placement);
  const rename = async (name: string) => {
    const to = await shellUi.renameFile(workspaceId, file.absPath, name);
    // The row follows the file to its new name.
    const rel = to && to.startsWith(folder.path) ? to.slice(folder.path.replace(/\/$/, "").length + 1) : undefined;
    if (rel) requestAnimationFrame(() => tree?.keepFocus(fileKey(folder.id, rel)));
  };
  return (
    <div role="treeitem" aria-level={depth + 1} {...(tree?.rowProps(key, file.name) ?? {})}>
      <div className="kx-tree-row" style={{ paddingLeft: indent(depth) }} data-selected={tree?.selected.has(key) || undefined} data-drop={dropAt === key ? "inside" : undefined} {...dropProps(key)}>
        <span className="kx-tree-disclosure" />
        {renaming ? (
          <span className="kx-tree-label kx-linked-file-row" data-kind={shows}>
            <Icon name={fileIcon(file)} />
            <RenameField
              initial={file.name}
              isFile
              label="File name"
              check={(name) => nameProblem(name, { siblings, isFile: true, unique: true })}
              commit={rename}
              onDone={() => {
                tree?.setRenaming(undefined);
                tree?.keepFocus(key);
              }}
            />
          </span>
        ) : (
          <button
            className="kx-tree-label kx-linked-file-row"
            tabIndex={tree ? -1 : undefined}
            data-kind={shows}
            data-linked-path={file.path}
            {...(item ? itemAttrs(item) : {})}
            draggable={!!item}
            onDragStart={(e) => {
              if (!item) return;
              libraryItems()?.setItemDrag(e.dataTransfer, [{ ...item, detail: shows }]);
            }}
            onClick={(e) => {
              if (tree && !tree.press(key, e)) return;
              if (e.detail > 1) return;
              void openFile(e.altKey ? "split" : "tab").then(() => tree?.keepFocus(key));
            }}
            onDoubleClick={() => void shellUi.focus("content")}
            onContextMenu={async (e) => {
              e.preventDefault();
              e.stopPropagation();
              const point = { x: e.clientX, y: e.clientY };
              const withId = await ensureFileId(workspaceId, file).catch(() => undefined);
              if (!withId) return;
              const extra: (MenuEntry | "-")[] = [
                { label: "Rename", icon: "pen", shortcut: SHORTCUTS.rename, disabled: folder.missing, run: () => tree?.setRenaming(key) },
                { label: "Duplicate", icon: "duplicate", shortcut: SHORTCUTS.duplicate, run: () => void duplicateFiles([withId.absPath]) },
                { label: "Copy file", icon: "copy", shortcut: SHORTCUTS.copy, run: () => void shellUi.copyFiles([withId.absPath]).then(() => toast(`Copied “${withId.name}”`)) },
                { label: "Open terminal here", icon: "terminal", disabled: folder.missing, run: () => void openFolderTerminal(workspaceId, folder.id, parentDir(file.path), `Terminal · ${file.name}`) },
                { label: "Open in default app", icon: "external", run: () => void shellUi.openPath(withId.absPath) },
                { label: "Reveal in Finder", icon: "reveal", run: () => void shellUi.revealPath(withId.absPath) },
                { label: "Move to Trash", icon: "trash", shortcut: SHORTCUTS.trash, run: () => void trashFiles([withId.absPath]) },
              ];
              showMenu({ ...point, entries: itemMenuEntries([{ item: { kind: "file", id: withId.id }, title: withId.name }], extra) });
            }}
            title={`${file.path}${file.indexed ? " · searchable" : ""}`}
          >
            <Icon name={fileIcon(file)} />
            <span>{file.name}</span>
          </button>
        )}
      </div>
    </div>
  );
}
