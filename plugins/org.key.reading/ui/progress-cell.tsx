// The library's Progress cell (org.key.reading, roadmap L3): pages seen of the page count, as a
// page filling up and a percentage. Reading status is a separate column; nothing here sets it.
import { ProgressPage } from "../../../apps/key-office/apps/key/src/renderer/motion";
import { progressText } from "./lists-model";
import "./lists.css";

export function ProgressCell({ pagesRead, pageCount }: { pagesRead?: number | null; pageCount?: number | null }) {
  const text = progressText(pagesRead, pageCount);
  if (!text || !pageCount) return null;
  const value = Math.min(Math.max(0, pagesRead ?? 0), pageCount) / pageCount;
  return (
    <span className="kx-cell-progress" title={text}>
      <ProgressPage value={value} size={12} aria-label={`Reading progress: ${text}`} />
      <span aria-hidden="true">{`${Math.round(value * 100)}%`}</span>
    </span>
  );
}
