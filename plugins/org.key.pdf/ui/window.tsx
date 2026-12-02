// A PDF tab's page (the shell's native view, main's "pdf" kind; src/renderer/pdf.html loads
// it). The other plugins' renderer halves load after the first paint, so the reader's seams (the
// library's works and references, search's analysis, a web PDF's control) are here as in the
// main window.
import { createRoot } from "react-dom/client";
import { PdfWindow } from "./PdfWindow";
import "@key/design-system/styles.css";
import "./pdf-window.css";
import "../../../apps/key-office/apps/key/src/renderer/menu.css";
import "../../../apps/key-office/apps/key/src/renderer/reduced-effects";
import { startThemeSync } from "../../../apps/key-office/apps/key/src/renderer/theme/apply-theme";
// The plugin theme chosen in Settings › Appearance, applied live (K10).
startThemeSync();
// Shared reader detects the canonical native backend through this marker.
Object.defineProperty(window, "__TAURI_INTERNALS__", {
  value: {},
  configurable: true,
});
void import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
createRoot(document.getElementById("root")!).render(<PdfWindow />);
