// Small badges the Citations pane and the bubble share: where a citation comes from, and whether
// its works are in the user's library.
import type { CiteStatus, LibStatus } from "../library";
import type { Origin } from "../model";

const CITE_LABEL: Record<CiteStatus, string> = { in: "In library", likely: "Likely in library", partly: "Partly in library", none: "Not in library", unknown: "Can’t tell" };
const WORK_LABEL: Record<LibStatus, string> = { certain: "In library", likely: "Likely in library", none: "Not in library", unknown: "Can’t tell" };

/** Library status, its reason on hover. */
export function LibBadge({ status, reason, work }: { status: CiteStatus | LibStatus; reason?: string; work?: boolean }) {
  const label = work ? WORK_LABEL[status as LibStatus] : CITE_LABEL[status as CiteStatus];
  const tone = status === "in" || status === "certain" ? "in" : status === "likely" || status === "partly" ? "likely" : status === "none" ? "none" : "unknown";
  return (
    <span className="kd-lib" data-tone={tone} title={reason ? `${label}: ${reason}` : label}>
      <span className="kd-lib-dot" aria-hidden="true" />
      {label}
    </span>
  );
}

/** "Zotero", "Key", "Zotero + Key". */
export function OriginBadge({ origins, names }: { origins: Origin[]; names?: string[] }) {
  const label = (names ?? origins).join(" + ");
  return (
    <span className="kd-origin" data-origin={origins.length > 1 ? "mixed" : origins[0]} title={origins.length > 1 ? `Cited through ${label}` : `${label} citation`}>
      {label}
    </span>
  );
}
