import React, { lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import "./chrome-tokens.css";
import { openLayers, trackDetailsMenus } from "@key-reader/ui/dismiss";
import { anchorDetailsMenus, anchorMenuPanels } from "@key/design-system/anchored";
import { showFullTextOnHover } from "@key/design-system/truncation";
import { OverflowTabs, trackPaneTiers } from "@key/design-system/overflow";
import { provideOverflowTabs } from "@key-reader/ui/SegmentedTabs";
import App from "./App";
import { shellUi } from "./actions-shell";
import { preloadNoteEditorWhenIdle } from "./note-editor";
import QuickCapture from "./QuickCapture";
// A deck's slide show and presenter view (main/slide-show.ts): their own small page.
const SlideShow = lazy(() => import("./show/SlideShow"));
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
// Key's one AutoCorrect list in every text field and editable text (the note editor does its own).
if (location.hash !== "#show") installAutoCorrect();
if (location.hash !== "#capture" && location.hash !== "#show") void registerSandboxedPlugins();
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
// Text cut short by an ellipsis or a line clamp shows all of it in a tooltip.
showFullTextOnHover();
(window as unknown as { __keyOpenOverlays?: () => number }).__keyOpenOverlays = openLayers;
// The note editor is out of the startup bundle; fetch it once the shell has settled so the
// first note or source page shows its editor at once, without shifting the page.
if (location.hash !== "#capture" && location.hash !== "#show" && !location.hash.startsWith("#view/")) preloadNoteEditorWhenIdle();
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {location.hash === "#capture" ? (
      <QuickCapture />
    ) : location.hash.startsWith("#view/") ? (
      <ContributedPage hash={location.hash} />
    ) : location.hash === "#show" ? (
      <Suspense fallback={null}>
        <SlideShow />
      </Suspense>
    ) : (
      <App />
    )}
  </React.StrictMode>,
);

import "./mac-shell.css";
// Menus last: one look over every surface's own values.
import "./menu.css";
