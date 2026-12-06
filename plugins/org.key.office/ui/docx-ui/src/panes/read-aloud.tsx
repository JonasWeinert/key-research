// Read Aloud player (egui read_aloud.rs): a small floating bar at the document's top right with
// previous / play-pause / next / stop, speed and "Skip citations and bibliography". Every control
// runs a `readAloud.*` command; the host speaks and moves the caret with the sentence.
import { useEffect, useState } from "react";
import type { EditorController } from "../state/editor";
import { registerUiCommand } from "../state/editor";
import { engine, errorText } from "../dialogs/b/kit";
import { Glyph, IconButton } from "./kit";

interface Status {
  state: "playing" | "paused" | "stopped";
  open: boolean;
  index: number;
  count: number;
  rate: number;
  skipCitations: boolean;
  error?: string | null;
}

const listeners = new Set<() => void>();
const poke = () => listeners.forEach((l) => l());

registerUiCommand("review.readAloud", async (editor, params) => {
  try {
    await engine(editor, "review.readAloud", params);
  } catch (e) {
    editor.host.notify?.(errorText(e), "error");
  }
  poke();
});

export function ReadAloudPlayer({ editor }: { editor: EditorController }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const l = () => setTick((t) => t + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastError: string | null = null;
    const poll = async () => {
      try {
        // Applying the patch moves the caret with the sentence being read.
        const s = await engine<Status>(editor, "readAloud.status");
        if (!live) return;
        setStatus(s);
        if (s.error && s.error !== lastError) editor.host.notify?.(s.error, "warning");
        lastError = s.error ?? null;
        if (s.open) timer = setTimeout(poll, s.state === "playing" ? 250 : 900);
      } catch {
        if (live) setStatus(null);
      }
    };
    void poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [editor, tick]);
  if (!status?.open) return null;
  const run = async (id: string, params?: unknown) => {
    try {
      await engine(editor, id, params);
    } catch (e) {
      editor.host.notify?.(errorText(e), "error");
    }
    setTick((t) => t + 1);
  };
  const { state, index, count } = status;
  const what = state === "playing" ? `Sentence ${Math.min(index + 1, count)} / ${count}` : state === "paused" ? "Paused" : count > 0 && index >= count ? "Finished" : "Stopped";
  return (
    <div className="kdxp-player" role="toolbar" aria-label="Read Aloud">
      <div className="kdxp-player-bar">
        <IconButton label="Previous sentence" disabled={!(count > 0 && index > 0)} onClick={() => void run("readAloud.previous")}>
          <Glyph name="skipBack" />
        </IconButton>
        <IconButton label={state === "playing" ? "Pause" : "Play"} onClick={() => void run("readAloud.playPause")}>
          <Glyph name={state === "playing" ? "pause" : "play"} />
        </IconButton>
        <IconButton label="Next sentence" disabled={!(index + 1 < count)} onClick={() => void run("readAloud.next")}>
          <Glyph name="skipForward" />
        </IconButton>
        <IconButton label="Stop" onClick={() => void run("readAloud.stop")}>
          <Glyph name="stop" />
        </IconButton>
        <small>{what}</small>
      </div>
      <div className="kdxp-player-bar">
        <span className="kdxp-faint" style={{ color: "var(--kx-text-3)" }}>Speed</span>
        <input type="range" min={0.5} max={3} step={0.05} defaultValue={status.rate} key={status.rate} aria-label="Reading speed" onPointerUp={(e) => void run("readAloud.speed", { value: Number((e.target as HTMLInputElement).value) })} onKeyUp={(e) => void run("readAloud.speed", { value: Number((e.target as HTMLInputElement).value) })} />
        <button type="button" className="kdxp-btn" title="Normal speed" onClick={() => void run("readAloud.speed", { value: 1 })}>
          {status.rate.toFixed(2)}×
        </button>
      </div>
      <label className="kdxp-check">
        <input type="checkbox" checked={status.skipCitations} onChange={(e) => void run("readAloud.skipCitations", { value: e.target.checked })} />
        <span>Skip citations and bibliography</span>
      </label>
    </div>
  );
}
