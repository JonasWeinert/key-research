import { createRoot } from "react-dom/client";
import PdfReader from "./PdfReader";
import "@key/design-system/styles.css";
import "./menu.css";
import "./reduced-effects";
import { startThemeSync } from "./theme/apply-theme";
// The plugin theme chosen in Settings › Appearance, applied live (K10).
startThemeSync();
// Shared reader detects the canonical native backend through this marker.
Object.defineProperty(window, "__TAURI_INTERNALS__", {
  value: {},
  configurable: true,
});
createRoot(document.getElementById("root")!).render(<PdfReader />);
