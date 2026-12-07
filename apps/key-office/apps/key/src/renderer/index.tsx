import React from "react";
import { createRoot } from "react-dom/client";
import "./chrome-tokens.css";
import { openLayers, trackDetailsMenus } from "@key-reader/ui/dismiss";
import { anchorDetailsMenus, anchorMenuPanels } from "@key/design-system/anchored";
import { OverflowTabs, trackPaneTiers } from "@key/design-system/overflow";
import { provideOverflowTabs } from "@key-reader/ui/SegmentedTabs";
import App from "./App";
import { shellUi } from "./actions-shell";
import QuickCapture from "./QuickCapture";
import TrayPanel from "./TrayPanel";
import CiteFinderWindow from "./CiteFinderWindow";
import { ContributedPage } from "./contributions/views";
// First-party plugins' renderer parts: their panels, views, palette rows and settings pages.
import "./plugin-index";
// Third-party sandboxed plugins' declared UI (none unless the person allowed them).
import { registerSandboxedPlugins } from "./plugin-ui/register";
import "@key/design-system/styles.css";
import "./design-shell.css";
import "./native.css";
import "./chrome.css";
import "./reduced-effects";
import { installAutoCorrect } from "./spelling/autocorrect-dom";
import { startThemeSync } from "./theme/apply-theme";
// The shell starts only on its own page (index.html marks its root). Another page that shares
// the shell's modules (a PDF tab's page loads the plugins' renderer halves, and a lazy chunk
// such as the note editor's can import the chunk this module is bundled in) must not draw a
// second shell.
function start() {
  // The plugin theme chosen in Settings › Appearance, applied live (K10).
  startThemeSync();
  // The macOS window uses sidebar vibrancy; let the sidebar stay translucent there.
  if (/Macintosh/.test(navigator.userAgent))
    document.documentElement.classList.add("kx-vibrancy");
  // Native full screen hides the traffic lights; the chrome drops their inset (mac-shell.css).
  {
    const key = (window as unknown as { key?: { on?: (e: string, f: (v: unknown) => void) => void; action?: unknown } }).key;
    const set = (on: unknown) => document.documentElement.toggleAttribute("data-full-screen", on === true);
    key?.on?.("full-screen", set);
    // A window that is not a shell (capture, slide show) has no answer, as before.
    if (key?.action) void shellUi.fullScreen().then(set, () => {});
  }
  // A deck's slide show and presenter view are org.key.office's `show` view in windows of their own.
  const slideShow = location.hash === "#view/show";
  // Key's one AutoCorrect list in every text field and editable text (the note editor does its own).
  if (!slideShow) installAutoCorrect();
  if (location.hash !== "#capture" && location.hash !== "#cite-finder" && location.hash !== "#tray" && !slideShow) void registerSandboxedPlugins();
  // <details> menus close like every other overlay (outside press, scrolling away, Escape).
  trackDetailsMenus("details.kx-menu, details.key-library-tools-menu");
  // …and hang from their summary: flipped at the window's edge, kept on screen, following it.
  anchorDetailsMenus();
  anchorMenuPanels();
  // Every content pane says how wide it is: narrow, medium or wide, on the
  // shared breakpoints (PANE_TIERS), so pane CSS never reads the viewport.
  trackPaneTiers(".key-content-pane");
  // Every segmented tab row puts the tabs that do not fit into a "N more" pop-up.
  provideOverflowTabs(OverflowTabs as never);
  // Text cut short by an ellipsis or a line clamp shows all of it in a tooltip. Loaded on its
  // own: the design system's index (which lazily loaded editors import) re-exports it, and a
  // static import here would put it in this entry's chunk for them to import.
  void import("@key/design-system/truncation").then(({ showFullTextOnHover }) => showFullTextOnHover());
  (window as unknown as { __keyOpenOverlays?: () => number }).__keyOpenOverlays = openLayers;
  createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      {location.hash === "#capture" ? (
        <QuickCapture />
      ) : location.hash === "#tray" ? (
        <TrayPanel />
      ) : location.hash === "#cite-finder" ? (
        <CiteFinderWindow />
      ) : location.hash.startsWith("#view/") ? (
        <ContributedPage hash={location.hash} />
      ) : (
        <App />
      )}
    </React.StrictMode>,
  );
}
if (document.getElementById("root")?.dataset.page === "shell") start();

import "./mac-shell.css";
// Menus last: one look over every surface's own values.
import "./menu.css";
