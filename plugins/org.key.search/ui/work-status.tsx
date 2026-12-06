// The status bar's background-work item (org.key.search): indexing with its progress, a pause, a
// model downloading for search, a PDF's references being found, or OpenAlex lookups. A click
// shows the indexing activity above it, or the library when there is none.
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { ActivityPanel, activityLabel, isActive, olderSources, referencesProgress, useLibraryStatus } from "./index-activity";
import type { LibraryStatus } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { ModelsListing } from "../../../apps/key-office/apps/key/src/renderer/models-ui";
import type { StatusItem } from "../../../apps/key-office/apps/key/src/shared/status-items";
import type { ContributedStatus, StatusContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/status";

const megabytes = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6)).toLocaleString()} MB`);

/** The item while an on-device model downloads (on first need, or the user asked). */
export function modelsWorkItem(listing: ModelsListing | undefined): StatusItem | undefined {
  const active = listing?.models.find((m) => m.state === "downloading");
  if (!active) return undefined;
  const percent = active.total ? Math.min(100, Math.floor((active.received / active.total) * 100)) : 0;
  return {
    id: "work",
    label: `${active.name} ${percent}%`,
    progress: active.total ? active.received / active.total : 0,
    title: `Downloading ${active.title}: ${megabytes(active.received)} of ${megabytes(active.total)}`,
    priority: 90,
  };
}

/** The bar's item and what a click on it opens. */
export function useWorkStatus({ invoke, workspaceId, openLibrary }: StatusContext): ContributedStatus | undefined {
  const status = useLibraryStatus(invoke, workspaceId);
  const item = workItem(status);
  if (!item) return undefined;
  const pause = (paused: boolean) => { if (workspaceId) void libraryAction("search.index.control", { workspaceId, action: paused ? "pause" : "resume" }).catch(() => {}); };
  const continueOnBattery = () => void invoke("store_power_continue", {}, workspaceId).catch(() => {});
  return {
    item,
    className: "kx-status-work",
    ...(status?.activity
      ? { popover: { label: "Indexing activity", content: <ActivityPanel activity={status.activity} modelReady={status.model.state === "ready"} onPause={pause} onContinue={continueOnBattery} power={status.power} backfill={status.backfill} references={status.references} /> } }
      : { onClick: openLibrary }),
  };
}

/** Background work in the library: indexing (with its progress), a pause, or OpenAlex lookups. */
export function workItem(status: LibraryStatus | undefined): StatusItem | undefined {
  const activity = status?.activity;
  if (!status) return undefined;
  // A model downloading (on first need, or the user asked) is the work going on.
  const download = modelsWorkItem(status.models);
  if (download && !(activity && isActive(activity))) return download;
  if (activity && (isActive(activity) || (activity.paused && olderSources(status.backfill) > 0))) {
    const { label, fraction } = activityLabel(activity, status.power);
    const held = activity.held && !activity.paused && !activity.reading && !activity.embedding;
    return {
      id: "work",
      label,
      ...(activity.paused || held ? { icon: "pause" } : fraction === undefined ? { busy: true, icon: "indexing" } : { progress: fraction }),
      title: held
        ? "Key waits to index the rest to save power; sources you open are still indexed. Click for Continue anyway."
        : activity.paused
        ? "Indexing is paused. Search works on what is already indexed. Resume in Settings › This workspace › Indexing."
        : `Reading ${activity.reading?.title ?? activity.embedding?.title ?? "your sources"} so search can find it. This runs on this Mac.`,
      priority: 90,
    };
  }
  // A PDF's references being found or looked up, once indexing is quiet.
  const references = referencesProgress(status.references);
  if (references)
    return {
      id: "work",
      label: references.label,
      ...(references.fraction === undefined ? { busy: true, icon: "references" } : { progress: references.fraction }),
      title: `Finding the reference list${status.references?.title ? ` of ${status.references.title}` : ""} and linking each entry to the work it names`,
      priority: 90,
    };
  if (status.enrichment)
    return {
      id: "work",
      label: `Looking up ${status.enrichment.toLocaleString()}`,
      icon: "databaseSearch",
      title: `${status.enrichment.toLocaleString()} sources waiting to have their details filled in from OpenAlex, a free catalogue of scholarly works. Only identifiers and titles are sent.`,
      priority: 90,
    };
  return undefined;
}
