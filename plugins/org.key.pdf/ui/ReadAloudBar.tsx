// Read Aloud's player in the PDF reader and reading mode: previous and next sentence, play and
// pause, the speed, where the reading is, and Close (which stops it). read-aloud.ts runs it.
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import type { ReadAloudStatus } from "./read-aloud";

const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];

export function ReadAloudBar({
  status,
  onControl,
  onClose,
}: {
  status: ReadAloudStatus;
  onControl(action: "playPause" | "next" | "previous" | "rate", rate?: number): void;
  onClose(): void;
}) {
  const playing = status.state === "playing";
  const speeds = SPEEDS.includes(status.rate) ? SPEEDS : [...SPEEDS, status.rate].sort((a, b) => a - b);
  return (
    <div className="key-pdf-read-aloud" role="toolbar" aria-label="Read aloud">
      <button className="key-pdf-tool" aria-label="Previous sentence" title="Previous sentence" onClick={() => onControl("previous")}>
        <Icon name="skipBack" />
      </button>
      <button className="key-pdf-tool" aria-label={playing ? "Pause" : "Play"} title={playing ? "Pause" : status.state === "stopped" ? "Read again from the start" : "Carry on reading"} onClick={() => onControl("playPause")}>
        <Icon name={playing ? "pause" : "play"} />
      </button>
      <button className="key-pdf-tool" aria-label="Next sentence" title="Next sentence" onClick={() => onControl("next")}>
        <Icon name="skipForward" />
      </button>
      <select className="key-pdf-read-aloud-speed" aria-label="Reading speed" title="Reading speed" value={status.rate} onChange={(event) => onControl("rate", Number(event.target.value))}>
        {speeds.map((speed) => (
          <option key={speed} value={speed}>
            {speed}×
          </option>
        ))}
      </select>
      <span className="key-pdf-read-aloud-place" aria-live="polite">
        {status.state === "stopped" && status.index >= status.count ? "Finished" : `${Math.min(status.index + 1, status.count)} of ${status.count}`}
      </span>
      <button className="key-pdf-tool" aria-label="Stop reading aloud" title="Stop reading aloud" onClick={onClose}>
        <Icon name="stop" />
      </button>
      {status.error && (
        <p className="key-pdf-read-aloud-error" role="alert">
          {status.error}
        </p>
      )}
    </div>
  );
}
