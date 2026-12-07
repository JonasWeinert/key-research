import { installMenubarSync } from "./contributions/menubar";
import { shellUi } from "./actions-shell";
import { libraryAction } from "./actions-library";
import { registerRemoteCommands } from "./commands/remote-commands";
import type { CommandMetadata } from "./commands/registry";
import { activeSurface } from "./commands/surface-commands";
import { installVim } from "./commands/navigation";
import { installVimEditing } from "./vim/controller";
import ShortcutHints from "./commands/ShortcutHints";
// Answers the Go menu's commands for the window: Open Quickly, Commands, Copy Link,
// Copy Citation, Send to… and the shortcut list. Commands act on what is selected
// (library rows, canvas cards) or else on the focused pane's item.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { activeEditorKind, commandRegistry } from "./commands/registry";
import { commandSpec, paletteCommands } from "./commands/catalog";
import { setEffectiveKeymap } from "./contributions/shortcuts";
import { currentPlatform } from "./commands/keys";
import { installShortcuts } from "./commands/dispatcher";
import type { KeyboardSettings } from "../shared/keyboard-settings";
import { openKeySettings } from "./settings-catalog";
import { copyCitation, copyInTextCitation, copyItemLink, describeCount, openItemAt, sendToNote, toast, type InsertMode } from "./item-actions";
import { seam } from "./contributions/seams";
import { isPluginEnabled, subscribePlugins } from "./contributions/lifecycle";
import type { CanvasItems } from "../../../../../../plugins/org.key.canvas/ui/api";
import { onSendTo, quickLook, quickLookCurrent, quickLookTarget, selectedItems, showInInspector } from "./item-ui";
import { bridge, type Invoke, type Note } from "./library-api";
import Palette, { type Command } from "./Palette";
import { useSearchPopup } from "./contributions/search";
import type { DraggedItem } from "./item-link";
import { notesChanged } from "./note-events";
import { openHelp } from "./help/nav";

type Open = { mode: "open" } | { mode: "search"; text?: string } | { mode: "commands" } | { mode: "send"; items: DraggedItem[] };

export default function CommandCenter({
  invoke,
  workspaceId,
  commands,
  section,
  keyboard,
  viewId,
}: {
  viewId?: string;
  keyboard?: KeyboardSettings;
  invoke: Invoke;
  workspaceId?: string;
  /** The focused pane's section; the library's search starts with sources only. */
  section?: string;
  /** The window's own commands (new note, toggle sidebar …). */
  commands: Command[];
}) {
  const [open, setOpen] = useState<Open>();
  const [mode, setMode] = useState<InsertMode>("link");
  // The search window is org.key.search's (`org.key.search.popup`).
  const search = useSearchPopup();
  const close = () => setOpen(undefined);
  const current = () => selectedItems();
  useSyncExternalStore(commandRegistry.subscribe, commandRegistry.snapshot, commandRegistry.snapshot);
  const context = () => ({ view: viewId, editor: activeEditorKind(), surface: activeSurface(), workspace: !!workspaceId, selected: current().length > 0 });
  // Menus and buttons label their shortcuts from the same keymap (contributions/shortcuts.ts).
  setEffectiveKeymap(keyboard?.keymap);
  useEffect(() => installShortcuts(document, commandRegistry, {
    platform: currentPlatform(), keymap: () => keyboard?.keymap ?? {}, context,
    onError: error => toast(String(error)),
  }), [keyboard, workspaceId, viewId]);
  useEffect(() => installVim(document, () => keyboard?.vim === true, id => {
    void commandRegistry.execute(id, context()).catch(error => toast(String(error)));
  }), [keyboard, workspaceId, viewId]);
  // Vim in notes, documents and decks: modes, operators and motions on the editors' own edits.
  useEffect(() => installVimEditing(window, { enabled: () => keyboard?.vim === true, keymap: () => keyboard?.keymap ?? {}, platform: currentPlatform() }), [keyboard]);
  useEffect(() => {
    let queued = false, live = true;
    const send = () => {
      if (queued) return; queued = true;
      queueMicrotask(() => { queued = false; if (live) bridge().syncCommands?.(commandRegistry.metadata()); });
    };
    send(); const off = commandRegistry.subscribe(send);
    return () => { live = false; off(); };
  }, []);
  // S9: the menu bar's plugin and editor menus, for what has the focus now.
  const contextRef = useRef(context);
  contextRef.current = context;
  useEffect(() => installMenubarSync(commandRegistry, () => contextRef.current(), (entries) => bridge().syncMenubar?.(entries), [subscribePlugins]), []);
  const [remoteCommands, setRemoteCommands] = useState<CommandMetadata[]>([]);
  useEffect(() => {
    let live = true;
    setRemoteCommands([]);
    const load = () => { if (viewId) void bridge().viewCommands?.(viewId).then(specs => { if (live) setRemoteCommands(specs); }).catch(() => {}); };
    load(); const off = bridge().on("view-commands-changed", value => { if ((value as { viewId?: string })?.viewId === viewId) load(); });
    return () => { live = false; off(); };
  }, [viewId]);
  useEffect(() => {
    if (!viewId) return;
    return registerRemoteCommands(commandRegistry, viewId, remoteCommands, (view, id) => shellUi.runCommand(view, id));
  }, [viewId, remoteCommands]);
  useEffect(() => onSendTo((items) => setOpen({ mode: "send", items })), []);
  // A highlight sent from a PDF reader.
  useEffect(() => bridge().on("send-items", (items) => setOpen({ mode: "send", items: items as DraggedItem[] })), []);
  useEffect(() => {
    const show = () => setTimeout(() => openKeySettings("keyboard"));
    window.addEventListener("key:shortcuts", show);
    return () => window.removeEventListener("key:shortcuts", show);
  }, []);
  useEffect(() => {
    // `detail`: text to search for (a selection looked up), from this window or, through
    // ui.search.open, from a reader in its own view.
    const show = (text?: unknown) => setTimeout(() => setOpen({ mode: "search", ...(typeof text === "string" && text.trim() ? { text: text.trim() } : {}) }));
    const local = (e: Event) => show((e as CustomEvent).detail);
    window.addEventListener("key:search", local);
    const off = bridge().on("search-open", show);
    return () => { window.removeEventListener("key:search", local); off(); };
  }, []);
  useEffect(() => {
    const run = (name: unknown) => {
      const items = current();
      switch (name) {
        case "quick-open":
          return setOpen({ mode: "open" });
        case "palette":
          return setOpen({ mode: "commands" });
        case "search":
          return setOpen({ mode: "search" });
        case "shortcuts":
          return openKeySettings("keyboard");
        // From the workspaces window: a workspace opened to import Zotero into.
        case "import-zotero":
          return void window.dispatchEvent(new CustomEvent("key:open-zotero"));
        case "highlights":
          return workspaceId && void shellUi.openContent({ section: "highlights", workspaceId });
        case "copy-link":
          // A text selection copies as usual; the shortcut is for items.
          if (document.getSelection()?.toString()) return;
          return items.length ? void copyItemLink(items.map((item) => ({ item, title: item.title }))) : toast("Select something to copy a link to");
        case "copy-citation":
          return items.length && workspaceId ? void copyCitation(invoke, workspaceId, items) : toast("Select a source or highlight to cite");
        case "copy-in-text":
          return items.length && workspaceId ? void copyInTextCitation(invoke, workspaceId, items) : toast("Select a source or highlight to cite");
        case "send-to":
          return items.length ? setOpen({ mode: "send", items }) : toast("Select something to send");
        // V8: the citation at the cursor in the note or document that has the keyboard: its
        // editor answers (note-editor/citation-card.ts, office-kit citations/controller.ts).
        case "citation.edit":
        case "citation.open-cited": {
          const detail = { action: name === "citation.edit" ? "edit" : "open", handled: false };
          window.dispatchEvent(new CustomEvent("key:citation-command", { detail }));
          return detail.handled ? undefined : toast("Put the cursor in a citation in a note or document first");
        }
        case "look-up": {
          // The text selected in this window; readers in their own views look up through their
          // selection menus (text/selection) instead.
          const text = document.getSelection()?.toString().trim();
          return text ? setOpen({ mode: "search", text: text.slice(0, 2000) }) : toast("Select some text to look up");
        }
      }
    };
    const base: Command[] = [
      { id: "quick-open", label: "Open quickly…", icon: "quickOpen", run: () => run("quick-open") },
      { id: "palette", label: "Commands…", icon: "command", run: () => run("palette") },
      { id: "search", label: "Search everything…", icon: "search", run: () => run("search") },
      // Key Help (the Help menu and the palette): the Help tab.
      { id: "help", label: "Key Help", icon: "help", keywords: "help lessons guides tutorial what's new tour", run: () => openHelp() },
      { id: "look-up", label: "Look up selection", icon: "search", keywords: "find define selected text", run: () => run("look-up") },
      { id: "copy-link", label: "Copy link", icon: "link", run: () => run("copy-link") },
      { id: "copy-citation", label: "Copy reference", icon: "cite", run: () => run("copy-citation") },
      { id: "copy-in-text", label: "Copy in-text citation", icon: "cite", run: () => run("copy-in-text") },
      { id: "send-to", label: "Send to…", icon: "send", run: () => run("send-to") },
      { id: "citation.edit", label: "Edit citation", icon: "pen", keywords: "change pages locator works cite", run: () => run("citation.edit") },
      { id: "citation.open-cited", label: "Open cited work", icon: "external", keywords: "source page reference cite", run: () => run("citation.open-cited") },
      { id: "selection.open-beside", label: "Open selection beside", icon: "split", run: () => { const item = current()[0]; if (item) openItemAt(item, "split", item.title); } },
      // Space and ⌘Y preview what the window's keys would (item-ui's quickLookCurrent): the row
      // under the pointer or the focused row before the selection.
      { id: "selection.quick-look", label: "Quick Look", icon: "quickLook", run: () => { if (quickLookCurrent()) return; const item = current()[0]; if (item) quickLook(item); } },
      { id: "selection.inspect", label: "Show selection in inspector", icon: "panelRight", run: () => showInInspector(current()) },
    ];
    const disposers = [...base, ...commands].map(command => commandRegistry.register(commandSpec(command, () => {
      // Copy reference and Copy in-text citation are org.key.citations' (gone while it is off).
      if ((command.id === "copy-citation" || command.id === "copy-in-text" || command.id.startsWith("citation.")) && !isPluginEnabled("org.key.citations")) return false;
      // Open quickly and Search everything are org.key.search's; ⌘K still lists the commands.
      if ((command.id === "quick-open" || command.id === "search" || command.id === "look-up") && !isPluginEnabled("org.key.search")) return false;
      // A focused button or tab keeps Space for itself (⌘Y still previews, from item-ui's keys).
      if (command.id === "selection.quick-look") return !!workspaceId && quickLookTarget(true) !== null && (current().length > 0 || !!quickLookTarget(false));
      if (["copy-link", "copy-citation", "copy-in-text", "send-to"].includes(command.id) || command.id.startsWith("selection."))
        return !!workspaceId && current().length > 0 && (command.id !== "copy-link" || !document.getSelection()?.toString());
      return !!workspaceId || ["settings", "workspace-settings", "shortcuts", "inspector", "sidebar"].includes(command.id);
    })));
    const execute = (name: unknown) => {
      if (typeof name !== "string") return;
      // Preserve the non-command startup intent used by the workspace window.
      if (name === "import-zotero") return run(name);
      // From the launcher: Help, or one lesson (`help:<lesson>`).
      if (name === "help" || name.startsWith("help:")) return openHelp(name.slice(5) || undefined);
      void commandRegistry.execute(name, context()).catch(error => toast(String(error)));
    };
    const local = (e: Event) => execute((e as CustomEvent).detail);
    window.addEventListener("key:command", local);
    const off = bridge().on("command", execute);
    return () => {
      window.removeEventListener("key:command", local); off(); disposers.forEach(dispose => dispose());
    };
  }, [invoke, workspaceId, commands, viewId]);
  if (!open || !workspaceId) return <ShortcutHints keymap={keyboard?.keymap ?? {}} context={context} />;
  const SearchPopup = search?.SearchPopup;
  const openSearchTab = search?.openSearchTab;
  const registered = paletteCommands(commandRegistry, context(), keyboard?.keymap ?? {}, currentPlatform(), error => toast(String(error)));
  if (open.mode === "send") {
    const items = open.items;
    // Canvases are org.key.canvas's (its seam): while it is off, Send to offers notes only.
    const canvases = seam<CanvasItems>("org.key.canvas.items");
    // Notes are org.key.notes's: while it is off, Send to offers canvases only.
    const notesOn = isPluginEnabled("org.key.notes");
    const kinds = [...(canvases ? ["canvas" as const] : []), ...(notesOn ? ["note" as const] : [])];
    const created = async (kind: "canvas" | "note") => {
      if (kind === "canvas" && canvases) {
        const canvas = await canvases.create(workspaceId);
        await canvases.send(workspaceId, canvas.id, items);
        openItemAt({ kind: "canvas", id: canvas.id }, "split", "Untitled canvas");
      } else {
        const note = await libraryAction("note.save", { workspaceId, id: null, sourceId: null, title: "", body: "" });
        notesChanged();
        await sendToNote(invoke, workspaceId, note.id, items, mode);
        openItemAt({ kind: "note", id: note.id }, "split", "Untitled note");
      }
    };
    return (
      <Palette
        invoke={invoke}
        workspaceId={workspaceId}
        label="Send to"
        placeholder={`Send ${describeCount(items)} to ${canvases && notesOn ? "a canvas or note" : canvases ? "a canvas" : "a note"}…`}
        options={{ kinds, titlesOnly: true, limit: 10 }}
        commands={[
          ...(canvases ? [{ id: "new-canvas", label: "New canvas with these", icon: "canvas" as const, run: () => void created("canvas").catch((e) => toast(String(e))) }] : []),
          ...(notesOn ? [{ id: "new-note", label: "New note with these", icon: "note" as const, run: () => void created("note").catch((e) => toast(String(e))) }] : []),
        ]}
        onPick={(target) => {
          const send = target.kind === "canvas" ? canvases?.send(workspaceId, target.id, items) : sendToNote(invoke, workspaceId, target.id, items, mode);
          if (!send) return;
          void send
            .then((undo) => toast(`${target.kind === "canvas" ? "Added" : mode === "embed" ? "Embedded" : mode === "cite" ? "Cited" : "Linked"} ${describeCount(items)} ${target.kind === "canvas" ? "to" : "in"} ${target.title}`, undo))
            .catch((e) => toast(String(e)));
        }}
        onClose={close}
        footer={
          <>
            <span>In a note, as</span>
            <span className="kx-palette-modes" role="group" aria-label="Insert as">
              {(["link", "embed", "cite"] as const).map((m) => (
                <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)}>
                  {m === "link" ? "Link" : m === "embed" ? "Embed" : "Citation"}
                </button>
              ))}
            </span>
          </>
        }
      />
    );
  }
  // Search is turned off: the palette lists the commands, and a command still runs.
  if (!SearchPopup || !openSearchTab)
    return <Palette invoke={invoke} workspaceId={workspaceId} label="Commands" placeholder="Type a command…" commands={registered} onPick={() => {}} onClose={close} />;
  if (open.mode === "search")
    return (
      <SearchPopup
        key={open.text ?? ""}
        invoke={invoke}
        workspaceId={workspaceId}
        label="Search"
        placeholder={section === "sources" ? "Search sources… (or choose All)" : "Search notes, sources, highlights, canvases and pages…"}
        start={{ kinds: section === "sources" && !open.text ? ["source"] : [], filters: [], ...(open.text ? { text: open.text } : {}) }}
        commands={registered}
        onExpand={(state) => openSearchTab(workspaceId, state)}
        onClose={close}
      />
    );
  return (
    <SearchPopup
      invoke={invoke}
      workspaceId={workspaceId}
      label={open.mode === "open" ? "Open quickly" : "Commands"}
      start={{ kinds: [], filters: [] }}
      onExpand={(state) => openSearchTab(workspaceId, state)}
      placeholder={open.mode === "open" ? "Open a note, source, highlight, canvas or page…" : "Type a command or search…"}
      commands={registered}
      commandsFirst={open.mode === "commands"}
      onClose={close}
    />
  );
}
