/** Native views (PDFs, web pages) stand still as pictures while a popover, sheet or drag floats
 * over them: the shell captures their frames (ui.overlay.open), recaptures when what is shown
 * changes, and shows them again when the overlay ends. One hook for every such overlay. */
import { useEffect, useState } from "react";
import { bridge } from "./library-api";
import { shellUi } from "./actions-shell";

export type OverlayFrame = { id: string; x: number; y: number; width: number; height: number; image: string };
export function useOverlayFrames(prefix: string, enabled = true) {
  const [frames, setFrames] = useState<OverlayFrame[]>([]);
  useEffect(() => {
    if (!enabled) return;
    const id = `${prefix}-${crypto.randomUUID()}`;
    let open = true;
    void shellUi.openOverlay(id).then((result) => open && setFrames((result?.frames ?? []) as OverlayFrame[])).catch(() => {});
    const off = bridge()?.on?.("global-overlay-frames", (value) => {
      const result = value as { id: string; frames: OverlayFrame[] };
      if (result.id === id) setFrames(result.frames);
    });
    return () => {
      open = false;
      off?.();
      void shellUi.closeOverlay(id).catch(() => {});
    };
  }, [prefix, enabled]);
  return frames;
}
