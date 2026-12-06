// A bulk Find PDFs run as it goes: a bar, the counts and a row per source with what is happening
// to it and what the person can do (show the browser tab that waits for a sign-in, open the
// publisher's page). Shown where the run was started (the selection panel: FindPdfProgressView);
// when that panel goes, the same view sits in a card under the content (FindPdfProgressCard, in
// the window's `content.tray`), which folds into the status bar (useFindPdfStatus) and opens again
// from there. Native views (PDFs, web pages) end above the tray, so nothing covers the card.
import { useEffect } from "react";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import type { IconName } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import type { ContributedStatus } from "../../../apps/key-office/apps/key/src/renderer/contributions/status";
import {
  browseForPdf,
  cancelFindPdfs,
  dismissFindPdfProgress,
  minimiseFindPdfProgress,
  showingInPanel,
  useFindPdfProgress,
  usePanelsShowing,
  type FindPdfProgress,
  type FindPdfRow,
  type FindPdfRowState,
} from "./find-pdf";
import "./find-pdf.css";
import { ActionMark, ProgressBar, Waiting, useActionOn } from "../../../apps/key-office/apps/key/src/renderer/motion";

const ICON: Record<FindPdfRowState, IconName> = {
  waiting: "pending",
  looking: "sync",
  "needs-you": "user",
  found: "check",
  page: "globe",
  saved: "globe",
  none: "notFound",
  failed: "warning",
  skipped: "skipped",
};

function counts(p: FindPdfProgress) {
  const waiting = p.rows.filter((r) => r.state === "needs-you").length;
  const pages = p.rows.filter((r) => r.state === "page").length;
  return { waiting, pages };
}

/** The run's one-line summary. */
export function progressSummary(p: FindPdfProgress) {
  const { waiting, pages } = counts(p);
  const head = p.running ? `Finding PDFs · ${p.done} of ${p.total}` : `Found ${p.found} of ${p.total} PDFs`;
  const tail = [p.found && p.running ? `${p.found} found` : "", pages ? `${pages} on the publisher’s page` : "", waiting ? `${waiting} waiting for you` : ""].filter(Boolean);
  return tail.length ? `${head} · ${tail.join(" · ")}` : head;
}

function Row({ row, workspaceId }: { row: FindPdfRow; workspaceId: string }) {
  const show = () => void bridge().action("browserBridge.show", { jobId: row.jobId }).catch(() => undefined);
  const open = () => void shellUi.openSource({ workspaceId, sourceId: row.id, title: row.title }).catch(() => undefined);
  // The lock opens once, when this row's PDF arrives while the list is showing.
  const found = useActionOn(row.state === "found");
  return (
    <li className="kx-find-progress-row" data-state={row.state} data-source={row.id}>
      {row.state === "looking" ? <Waiting kind="search" size={12} /> : found ? <ActionMark kind="pdfFound" size={12} /> : <Icon name={ICON[row.state]} size={12} />}
      <span className="kx-find-progress-text">
        <span className="kx-find-progress-title" title={row.title}>
          {row.title}
        </span>
        {row.detail && <small>{row.detail}</small>}
      </span>
      {row.state === "needs-you" && row.jobId && (
        <button type="button" className="kx-find-pdf-results-action" onClick={show}>
          Show in {row.browser ?? "browser"}
        </button>
      )}
      {(row.state === "page" || row.state === "saved") && row.url && (
        <button type="button" className="kx-find-pdf-results-action" onClick={() => void browseForPdf(row.url!, workspaceId, { id: row.id, title: row.title })}>
          Open page
        </button>
      )}
      {row.state === "found" && (
        <button type="button" className="kx-find-pdf-results-action" onClick={open}>
          Open
        </button>
      )}
    </li>
  );
}

/** The run's bar, counts and rows. `onMinimise`: the card's fold into the status bar. */
function ProgressBody({ progress, onMinimise }: { progress: FindPdfProgress; onMinimise?: () => void }) {
  const fraction = progress.total ? progress.done / progress.total : 0;
  // What needs the person first, then what is going on, then the rest in order.
  const rank = (r: FindPdfRow) => (r.state === "needs-you" ? 0 : r.state === "looking" ? 1 : 2);
  const rows = [...progress.rows].sort((a, b) => rank(a) - rank(b));
  return (
    <>
      <header className="kx-find-progress-head">
        <span role="status" aria-live="polite">
          {progressSummary(progress)}
        </span>
        {progress.running ? (
          <button type="button" className="kx-find-pdf-results-action" onClick={cancelFindPdfs}>
            Stop
          </button>
        ) : null}
        {onMinimise && (
          <button type="button" className="kx-icon-button" aria-label="Minimise to the status bar" title="Minimise to the status bar" onClick={onMinimise}>
            <Icon name="chevronDown" size={11} />
          </button>
        )}
        {!progress.running && (
          <button type="button" className="kx-icon-button" aria-label="Dismiss" title="Dismiss" onClick={dismissFindPdfProgress}>
            <Icon name="close" size={11} />
          </button>
        )}
      </header>
      <div className="kx-find-progress-bar" role="progressbar" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done} aria-label="Sources looked at">
        <ProgressBar slim value={fraction} />
      </div>
      <ul className="kx-find-progress-rows">
        {rows.map((row) => (
          <Row key={row.id} row={row} workspaceId={progress.workspaceId} />
        ))}
      </ul>
    </>
  );
}

/** In the panel the run was started from: while it shows, the card under the content stays away. */
export function FindPdfProgressView({ workspaceId }: { workspaceId: string }) {
  const progress = useFindPdfProgress();
  const here = !!progress && progress.workspaceId === workspaceId;
  useEffect(() => (here ? showingInPanel() : undefined), [here]);
  if (!here) return null;
  return (
    <section className="kx-find-progress" aria-label="Find PDFs progress">
      <ProgressBody progress={progress} />
    </section>
  );
}

/** The card under the content, once no panel shows the run (and while it is not minimised). */
export function FindPdfProgressCard() {
  const progress = useFindPdfProgress();
  const inPanels = usePanelsShowing();
  if (!progress || progress.minimised || inPanels > 0) return null;
  return (
    <div className="kx-find-progress-tray">
      <section className="kx-find-progress kx-find-progress-card" aria-label="Find PDFs progress">
        <ProgressBody progress={progress} onMinimise={() => minimiseFindPdfProgress(true)} />
      </section>
    </div>
  );
}

/** The status bar's item while the card is minimised: the run's progress; a click opens it. */
export function useFindPdfStatus(): ContributedStatus | undefined {
  const progress = useFindPdfProgress();
  if (!progress?.minimised) return undefined;
  const { waiting } = counts(progress);
  return {
    item: {
      id: "find-pdfs",
      label: progress.running ? `Finding PDFs ${progress.done}/${progress.total}` : `PDFs found ${progress.found}/${progress.total}`,
      ...(progress.running ? { progress: progress.total ? progress.done / progress.total : 0 } : { icon: "filePdf" }),
      priority: 70,
      ...(waiting ? { tone: "warning" as const } : {}),
      title: `${progressSummary(progress)}. Click to show.`,
    },
    onClick: () => minimiseFindPdfProgress(false),
  };
}
