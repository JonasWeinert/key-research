// A PDF tab's page (window.tsx): the reader, or, while PDF is turned off, the tab in its place
// saying so with Open with PDF, which turns PDF on and brings the reader back.
import { useState, useSyncExternalStore } from "react";
import { Button, EmptyState } from "@key/design-system";
import PdfReader from "./PdfReader";
import { isPluginEnabled, kernelPlugins, pluginStatesKnown, subscribePlugins } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";

const OWNER = "org.key.pdf";

/** In place of the reader while PDF is off: the PDF stays in the library, with its highlights
 *  and annotations. */
export function PdfOff() {
  const [error, setError] = useState("");
  const turnOn = () => {
    setError("");
    kernelPlugins.setEnabled({ pluginId: OWNER, enabled: true }).catch((e: unknown) => setError(String(e instanceof Error ? e.message : e)));
  };
  return (
    <main className="kx-pdf-off" data-plugin-off={OWNER} role="status" style={{ display: "grid", placeItems: "center", height: "100vh", padding: 24 }}>
      <EmptyState title="PDF is turned off" action={<Button variant="primary" onClick={turnOn}>Open with PDF</Button>}>
        This PDF stays in your library with its highlights and annotations.
        {error && <span role="alert"> {error}</span>}
      </EmptyState>
    </main>
  );
}

/** Main opens a PDF tab with `?pdf=off` while PDF is off: until this window hears the kernel,
 *  that is its word, so the reader never draws first. */
const offAtOpen = () => new URLSearchParams(globalThis.location?.search ?? "").get("pdf") === "off";

export function PdfWindow() {
  const on = useSyncExternalStore(subscribePlugins, () => (pluginStatesKnown() ? isPluginEnabled(OWNER) : !offAtOpen() && isPluginEnabled(OWNER)));
  return on ? <PdfReader /> : <PdfOff />;
}
