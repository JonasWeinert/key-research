// The workspaces window (main/launcher.ts) as a specimen: the real Launcher over a mocked
// bridge with fixed workspaces, in the theme the URL names. No vibrancy (headless has none), so
// the window shows its opaque fallback. Captured by apps/key-office/scripts/launcher-specimen.cjs.
import { createRoot } from "react-dom/client";
import "@key/design-system/styles.css";
import "../chrome-tokens.css";
import "../native.css";
import "../settings.css";
import "../global-drawer.css";
import "../modal.css";
import "./launcher.css";
import Launcher from "./Launcher";
import type { LauncherState } from "./api";

const query = new URLSearchParams(location.search);
document.documentElement.dataset.theme = query.get("theme") === "dark" ? "dark" : "light";
const day = 86_400_000, now = Date.parse("2026-11-30T12:00:00Z");
const state: LauncherState = {
  workspaces:
    query.get("state") === "welcome"
      ? []
      : [
          { id: "w1", name: "Thesis", root: "/Users/specimen/Key/Thesis", icon: "T", color: "#177878", missing: false, open: true, lastOpened: now, sources: 1284, notes: 212 },
          { id: "w2", name: "Sleep and memory review", root: "/Users/specimen/Key/Sleep and memory review", color: "#5b6bd6", missing: false, open: false, lastOpened: now - 2 * day, sources: 356, notes: 41 },
          { id: "w3", name: "Teaching", root: "/Users/specimen/Documents/Teaching", icon: "📚", color: "#c2410c", missing: false, open: false, lastOpened: now - 21 * day, sources: 88, notes: 1 },
          { id: "w4", name: "Old grant", root: "/Volumes/Archive/Grant 2024", missing: true, open: false, lastOpened: now - 400 * day },
        ],
  info: { version: "1.0.0", workspaceParent: "/Users/specimen/Key", zoteroFound: true, notices: "/notices.txt" },
  openAtLaunch: "workspaces",
  theme: "system",
  pendingFiles: [],
  recentTabs:
    query.get("state") === "welcome"
      ? []
      : [
          { workspaceId: "w1", ref: { type: "pdf", workspaceId: "w1", hash: "a", title: "Walker 2017 – Why We Sleep, chapter 6" } },
          { workspaceId: "w1", ref: { type: "content", section: "note", workspaceId: "w1", noteId: "n1", title: "Chapter 3 draft" } },
          { workspaceId: "w2", ref: { type: "content", section: "search", workspaceId: "w2", title: "Search: memory consolidation" } },
        ],
};
// Anything but reading the state is an unexpected call; the capture fails on it.
const unexpected: string[] = [];
(window as unknown as { launcherSpecimen: { unexpected: string[] } }).launcherSpecimen = { unexpected };
(window as unknown as { key: unknown }).key = {
  launcher: async (action: string) => {
    if (action === "state") return state;
    if (action === "find")
      return {
        titles: [
          { kind: "source", id: "s1", title: "Sleep and memory consolidation", byline: "Diekelmann & Born · 2010", workspaceId: "w2", workspaceName: "Sleep and memory review" },
          { kind: "note", id: "n2", title: "Memory: open questions", workspaceId: "w1", workspaceName: "Thesis" },
        ],
        text: [],
      };
    unexpected.push(action);
    throw new Error(`Unexpected launcher call: ${action}`);
  },
  on: () => () => {},
  pathForFile: () => "",
};
createRoot(document.getElementById("root")!).render(<Launcher />);
