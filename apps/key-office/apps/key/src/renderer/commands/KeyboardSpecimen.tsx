/** Static mocked-host fixture. This entry is never packaged in Key. */
import { useEffect, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import KeyboardSettings from "./KeyboardSettings";
import ShortcutHints from "./ShortcutHints";
import { commandRegistry } from "./registry";
import { commandSpec, paletteCommands } from "./catalog";
import { useCommands } from "./useCommands";
import { installShortcuts } from "./dispatcher";
import { installVim } from "./navigation";
import { currentPlatform } from "./keys";
import { sanitizeKeyboard, type KeyboardSettings as Preferences } from "../../shared/keyboard-settings";
import { DatabaseView } from "../DatabaseView";
import Palette from "../Palette";
import { GlobalDrawerHost } from "../GlobalDrawer";
import "../chrome-tokens.css";
import "@key/design-system/styles.css";
import "../design-shell.css";
import "../native.css";
import "../menu.css";
// The test table is a library list (.kx-list), the scroll container its virtual rows need.
import "../reference-library.css";
import "./specimen.css";
const context = () => ({});
const emptySearch = { titles: [], text: [], meaning: [], counts: {}, all: 0, semantic: false, pending: false };
const invoke = async <T,>() => emptySearch as T;
// Shell chrome only: overlays capture no native frames in this specimen.
(window as unknown as { key: unknown }).key = { on: () => () => {}, tabAction: async () => ({ frames: [] }), actionWindowId: () => 1, action: async (name: string) => (name === "ui.overlay.open" ? { frames: [] } : null) };
document.documentElement.dataset.theme = new URLSearchParams(location.search).get("theme") === "dark" ? "dark" : "light";
function Specimen() {
  const [prefs, setPrefs] = useState<Preferences>(() => sanitizeKeyboard(JSON.parse(localStorage.getItem("specimen.keyboard") ?? "{}")));
  const [mode, setMode] = useState<"settings" | "navigation">("settings"), [notice, setNotice] = useState("Ready"), [palette, setPalette] = useState(false), [selected, setSelected] = useState("row-1");
  const update = (next: Preferences) => { localStorage.setItem("specimen.keyboard", JSON.stringify(next)); setPrefs(next); };
  useCommands([
    { id: "search", label: "Search everything", icon: "search", run: () => setNotice("Search command ran") },
    { id: "palette", label: "Commands", icon: "command", run: () => setPalette(true) },
    { id: "new-note", label: "New note", icon: "note", run: () => setNotice("New note command ran") },
    { id: "new-canvas", label: "New canvas", icon: "canvas", run: () => setNotice("New canvas command ran") },
    { id: "library", label: "Show library", icon: "books", run: () => setNotice("Library command ran") },
    { id: "inspector", label: "Show inspector", icon: "panelRight", run: () => setNotice("Inspector command ran") },
    { id: "sidebar", label: "Hide sidebar", icon: "sidebar", run: () => setNotice("Sidebar command ran") },
    { id: "settings", label: "Key Settings", icon: "gear", run: () => setMode("settings") },
    { id: "shortcuts", label: "Keyboard shortcuts", icon: "keyboard", run: () => setMode("settings") },
    { id: "split", label: "Split right", icon: "split", run: () => setNotice("Split command ran") },
  ].map(command => commandSpec(command as Parameters<typeof commandSpec>[0])));
  useSyncExternalStore(commandRegistry.subscribe, commandRegistry.snapshot, commandRegistry.snapshot);
  useEffect(() => installShortcuts(document, commandRegistry, { keymap: () => prefs.keymap, context, platform: currentPlatform(), onError: error => setNotice(String(error)) }), [prefs]);
  useEffect(() => installVim(document, () => prefs.vim, () => setPalette(true)), [prefs]);
  const rows = Array.from({ length: 100 }, (_, i) => `row-${i + 1}`);
  return <main className="a5-specimen key-ui-root">
    <aside><strong>Key</strong><span>Keyboard specimen</span><button onClick={() => setMode("settings")} aria-current={mode === "settings" ? "page" : undefined}>Shortcuts</button><button onClick={() => setMode("navigation")} aria-current={mode === "navigation" ? "page" : undefined}>Navigation</button></aside>
    <div className="a5-specimen-body">
      <header><span>Key Settings / Keyboard</span><div>{["search", "palette", "inspector"].map(id => <button key={id} data-command-id={id} onClick={() => void commandRegistry.execute(id)}>{commandRegistry.get(id)?.title}</button>)}</div></header>
      <div className="a5-specimen-content">
        {mode === "settings" ? <div role="dialog" aria-modal="true" aria-label="Keyboard settings"><h1>Keyboard shortcuts</h1><KeyboardSettings keyboard={prefs} onChange={update} /></div> : <><h1>Research library</h1><p>Arrow keys move. Enable Vim navigation in Shortcuts to use j/k, gg/G and :.</p><label>Text input <input aria-label="Protected text input" /></label>
          <DatabaseView rows={rows} rowId={id => id} state={{ layout: "table", columns: [], sorts: [] }} onChange={() => {}} columns={[{ id: "title", label: "Title", width: 420, render: id => `Research project ${id.slice(4).padStart(3, "0")}` }]}
            label="Keyboard test rows" className="kx-list a5-test-table" isSelected={id => id === selected} isFocused={id => id === selected} onPointer={id => setSelected(id)} onOpen={id => setNotice(`Opened ${id}`)} renderListRow={id => id} renderCard={id => id} />
          <output aria-label="Selected row">{selected}</output></>}
      </div><footer><output aria-label="Command result">{notice}</output><span>Mock host · {prefs.vim ? "Vim enabled" : "Standard keys"}</span></footer>
    </div>
    <ShortcutHints keymap={prefs.keymap} context={context} /><GlobalDrawerHost />
    {palette && <Palette label="Commands" placeholder="Type a command" invoke={invoke} workspaceId="fixture" commands={paletteCommands(commandRegistry, {}, prefs.keymap, currentPlatform())} onPick={() => {}} onClose={() => setPalette(false)} />}
  </main>;
}
createRoot(document.getElementById("root")!).render(<Specimen />);
