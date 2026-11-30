// Answers the Go menu's commands for the window: Open Quickly, Commands, Copy Link,
// Copy Citation, Send to… and the shortcut list. Commands act on what is selected
// (library rows, canvas cards) or else on the focused pane's item.
import { useEffect, useState, useSyncExternalStore } from "react";
import { commandRegistry } from "./commands/registry";
import { commandSpec, paletteCommands } from "./commands/catalog";
import { currentPlatform } from "./commands/keys";
import { installShortcuts } from "./commands/dispatcher";
import type { KeyboardSettings } from "../shared/keyboard-settings";
import { GlobalDialog } from "./GlobalDrawer";
import { copyCitation, copyInTextCitation, copyItemLink, describeCount, openItemAt, sendToCanvas, sendToNote, toast, type InsertMode } from "./item-actions";
import { onSendTo, quickLook, selectedItems, showInInspector } from "./item-ui";
import { bridge, type Invoke, type Note } from "./library-api";
import Palette, { type Command } from "./Palette";
import SearchPopup from "./SearchPopup";
import { openSearchTab } from "./global-search";
import type { DraggedItem } from "./note-editor";
import { notesChanged } from "./note-events";

type Open = { mode: "open" } | { mode: "search" } | { mode: "commands" } | { mode: "send"; items: DraggedItem[] } | { mode: "shortcuts" };

export const SHORTCUTS: [string, [string, string][]][] = [
  [
    "Find and open",
    [
      ["⌘P", "Open quickly: any note, source, highlight, canvas or page"],
      ["⌘⇧F", "Search everything; ⌘↩ opens the search as a tab"],
      ["⌘K", "Commands for the selection"],
      ["Space or ⌘Y", "Quick Look at the selected or hovered item (↑↓ move through the list, Space or Esc closes)"],
      ["↩ / ⌥↩", "Open · open beside the current pane"],
      ["Click a link", "Follow it in the same pane (⌥ beside, ⌘ new tab)"],
      ["⌘[ ⌘]", "Back and forward in a pane"],
      ["⌘⇧T", "Reopen the last closed tab"],
      ["⌘1 … ⌘9", "Go to a tab"],
      ["⌃⇥ / ⌃⇧⇥", "Switch tabs, most recent first: hold ⌃, press ⇥ or a number, let go"],
      ["⇧⌘R", "In a PDF: reading mode, the text reflowed (again for the page view)"],
    ],
  ],
  [
    "Link and cite",
    [
      ["[[", "In a note: link to anything"],
      ["![[", "In a note: embed a note, highlight, source or canvas"],
      ["@", "In a note: cite a source, e.g. @smith p. 12"],
      ["⌘L", "Copy a link to the selection"],
      ["⌘⇧C", "Copy the reference (bibliography entry)"],
      ["⌘⇧A", "Copy an in-text citation"],
      ["⌘⇧S", "Send the selection to a canvas or note"],
      ["⌥⌘S", "Share: send a copy, export or copy what the tab shows"],
    ],
  ],
  [
    "Drag and drop",
    [
      ["Drop", "Link (in a note) or card (on a canvas)"],
      ["⌥ Drop", "Embed the item in a note"],
      ["⌘ Drop", "Cite the item in a note"],
      ["Hover a tab", "Switches to it while dragging"],
    ],
  ],
  [
    "Panels",
    [
      ["⌘⇧I", "Show or hide the inspector"],
      ["⌘⇧H", "All highlights"],
      ["⌘\\", "Split right"],
      ["⌃⌥Space", "Quick capture from anywhere"],
    ],
  ],
];

function Shortcuts({ onClose }: { onClose: () => void }) {
  return (
    <GlobalDialog label="Keyboard shortcuts" onClose={onClose}>
      <div className="kx-shortcuts">
        <h2>Keyboard shortcuts</h2>
        <div className="kx-shortcuts-grid">
          {SHORTCUTS.map(([group, rows]) => (
            <section key={group}>
              <h3>{group}</h3>
              <dl>
                {rows.map(([keys, what]) => (
                  <div key={keys}>
                    <dt>
                      <kbd>{keys}</kbd>
                    </dt>
                    <dd>{what}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </GlobalDialog>
  );
}

export default function CommandCenter({
  invoke,
  workspaceId,
  commands,
  section,
  keyboard,
}: {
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
  const close = () => setOpen(undefined);
  const current = () => selectedItems();
  useSyncExternalStore(commandRegistry.subscribe, commandRegistry.snapshot, commandRegistry.snapshot);
  const context = () => ({ workspace: !!workspaceId, selected: current().length > 0 });
  useEffect(() => installShortcuts(document, commandRegistry, {
    platform: currentPlatform(), keymap: () => keyboard?.keymap ?? {}, context,
    onError: error => toast(String(error)),
  }), [keyboard, workspaceId]);
  useEffect(() => onSendTo((items) => setOpen({ mode: "send", items })), []);
  // A highlight sent from a PDF reader.
  useEffect(() => bridge().on("send-items", (items) => setOpen({ mode: "send", items: items as DraggedItem[] })), []);
  useEffect(() => {
    const show = () => setTimeout(() => setOpen({ mode: "shortcuts" }));
    window.addEventListener("key:shortcuts", show);
    return () => window.removeEventListener("key:shortcuts", show);
  }, []);
  useEffect(() => {
    const show = () => setTimeout(() => setOpen({ mode: "search" }));
    window.addEventListener("key:search", show);
    return () => window.removeEventListener("key:search", show);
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
          return setOpen({ mode: "shortcuts" });
        // From the workspaces window: a workspace opened to import Zotero into.
        case "import-zotero":
          return void window.dispatchEvent(new CustomEvent("key:open-zotero"));
        case "highlights":
          return workspaceId && void bridge().tabAction("open-content", { section: "highlights", workspaceId });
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
      }
    };
    const base: Command[] = [
      { id: "quick-open", label: "Open quickly…", icon: "search", run: () => run("quick-open") },
      { id: "palette", label: "Commands…", icon: "info", run: () => run("palette") },
      { id: "search", label: "Search everything…", icon: "search", run: () => run("search") },
      { id: "copy-link", label: "Copy link", icon: "link", run: () => run("copy-link") },
      { id: "copy-citation", label: "Copy reference", icon: "quote", run: () => run("copy-citation") },
      { id: "copy-in-text", label: "Copy in-text citation", icon: "quote", run: () => run("copy-in-text") },
      { id: "send-to", label: "Send to…", icon: "arrowRight", run: () => run("send-to") },
      { id: "selection.open-beside", label: "Open selection beside", icon: "split", run: () => { const item = current()[0]; if (item) openItemAt(item, "split", item.title); } },
      { id: "selection.quick-look", label: "Quick Look", icon: "search", run: () => { const item = current()[0]; if (item) quickLook(item); } },
      { id: "selection.inspect", label: "Show selection in inspector", icon: "panelRight", run: () => showInInspector(current()) },
    ];
    const disposers = [...base, ...commands].map(command => commandRegistry.register(commandSpec(command, () => {
      if (["copy-link", "copy-citation", "copy-in-text", "send-to"].includes(command.id) || command.id.startsWith("selection."))
        return !!workspaceId && current().length > 0 && (command.id !== "copy-link" || !document.getSelection()?.toString());
      return !!workspaceId || ["settings", "workspace-settings", "shortcuts", "inspector", "sidebar"].includes(command.id);
    })));
    const execute = (name: unknown) => {
      if (typeof name !== "string") return;
      // Preserve the non-command startup intent used by the workspace window.
      if (name === "import-zotero") return run(name);
      void commandRegistry.execute(name, context()).catch(error => toast(String(error)));
    };
    const local = (e: Event) => execute((e as CustomEvent).detail);
    window.addEventListener("key:command", local);
    const off = bridge().on("command", execute);
    return () => {
      window.removeEventListener("key:command", local); off(); disposers.forEach(dispose => dispose());
    };
  }, [invoke, workspaceId, commands]);
  if (!open || !workspaceId) return null;
  if (open.mode === "shortcuts") return <Shortcuts onClose={close} />;
  const registered = paletteCommands(commandRegistry, context(), keyboard?.keymap ?? {}, currentPlatform());
  if (open.mode === "send") {
    const items = open.items;
    const created = async (kind: "canvas" | "note") => {
      if (kind === "canvas") {
        const canvas = await invoke<{ id: string; title: string }>("store_canvas_save", { id: null, title: "", doc: { version: 1, nodes: [], edges: [] } }, workspaceId);
        window.dispatchEvent(new Event("key:canvases-changed"));
        await sendToCanvas(invoke, workspaceId, canvas.id, items);
        openItemAt({ kind: "canvas", id: canvas.id }, "split", "Untitled canvas");
      } else {
        const note = await invoke<Note>("store_note_save", { id: null, sourceId: null, title: "", body: "" }, workspaceId);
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
        placeholder={`Send ${describeCount(items)} to a canvas or note…`}
        options={{ kinds: ["canvas", "note"], titlesOnly: true, limit: 10 }}
        commands={[
          { id: "new-canvas", label: "New canvas with these", icon: "canvas", run: () => void created("canvas").catch((e) => toast(String(e))) },
          { id: "new-note", label: "New note with these", icon: "note", run: () => void created("note").catch((e) => toast(String(e))) },
        ]}
        onPick={(target) => {
          const send = target.kind === "canvas" ? sendToCanvas(invoke, workspaceId, target.id, items) : sendToNote(invoke, workspaceId, target.id, items, mode);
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
  if (open.mode === "search")
    return (
      <SearchPopup
        invoke={invoke}
        workspaceId={workspaceId}
        label="Search"
        placeholder={section === "sources" ? "Search sources… (or choose All)" : "Search notes, sources, highlights, canvases and pages…"}
        start={{ kinds: section === "sources" ? ["source"] : [], filters: [] }}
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
