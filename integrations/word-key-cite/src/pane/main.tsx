// Key Cite for Word: the task pane page (and Word's shared runtime for the Key tab's buttons).
import "@key/native.css";
import "@key/design-system/styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { registerRibbon } from "./commands";
import { keepWithDocument } from "./word-target";
import "./pane.css";

declare const Office: any;

Office.onReady(() => {
  registerRibbon();
  // Opened in a template (Normal.dotm): every document made from it starts with Key Cite.
  if (/\.dot[xm]$/i.test(String(Office.context?.document?.url ?? ""))) keepWithDocument();
  // Word adds a sideloaded add-in's tab only once the add-in has run in that session: loading
  // it whenever Word starts keeps the Key tab on the ribbon after the first time.
  void Promise.resolve(Office.addin?.setStartupBehavior?.(Office.StartupBehavior?.load)).catch(() => undefined);
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
