// Which viewers keep their rasters: one policy for PDF readers and document (DOCX) tabs across
// all windows. Viewers on screen are hot. Of the others, the WARM_VIEWERS most recently used stay
// warm (their tiles and caches stay, so switching back is instant); the rest are put away: a PDF
// reader's view is released (and its document closed in key-desktop-host), a document tab is
// suspended (its canvas drops tiles and thumbnails, key-office-host its cached tiles; the document,
// its undo and the editor stay, and it draws again when shown).
export const WARM_VIEWERS = 2;

export interface Viewer {
  id: string;
  lastUsed: number;
}

/** The viewers to put away: those not shown, beyond the warm ones (the shown ones count toward the
 *  warm set, as the PDF readers' rule always did, so two readers side by side keep no third). */
export function coldViewers<T extends Viewer>(viewers: T[], shown: ReadonlySet<string>, warm = WARM_VIEWERS): T[] {
  const keep = Math.max(0, warm - viewers.filter((v) => shown.has(v.id)).length);
  return viewers
    .filter((v) => !shown.has(v.id))
    .sort((a, b) => b.lastUsed - a.lastUsed)
    .slice(keep);
}

export type DatabaseResidency = "shown" | "warm" | "putAway";
export type DatabaseViewer = Viewer & { database?: { workspaceId: string; id: string } };
export type DatabaseResidencyTarget = { workspaceId: string; id: string; state: DatabaseResidency };

/** A database can appear in several panes; its most resident pane wins. */
export function databaseResidencies(viewers: DatabaseViewer[], shown: ReadonlySet<string>): DatabaseResidencyTarget[] {
  const cold = new Set(coldViewers(viewers, shown).map(viewer => viewer.id));
  const result = new Map<string, DatabaseResidencyTarget>();
  const weight = { putAway: 0, warm: 1, shown: 2 };
  for (const viewer of viewers) {
    if (!viewer.database) continue;
    const state = shown.has(viewer.id) ? "shown" : cold.has(viewer.id) ? "putAway" : "warm";
    const key = JSON.stringify([viewer.database.workspaceId, viewer.database.id]);
    const old = result.get(key);
    if (!old || weight[state] > weight[old.state]) result.set(key, { ...viewer.database, state });
  }
  return [...result.values()];
}

/** Serialize changes per database so a slow put-away cannot overtake showing the same table. */
/** The scheduler's one host call: the typed catalogue action, never a second code path. */
export function databaseResidencyAction(run: (name: string, params: Record<string, unknown>) => Promise<unknown>) {
  return ({ workspaceId, id, state }: DatabaseResidencyTarget) => run("scheduler.residency.set", { workspaceId, databaseId: id, state });
}
export class DatabaseResidencyController {
  private entries = new Map<string, { target: DatabaseResidencyTarget; applied?: DatabaseResidency; running: boolean; present: boolean }>();
  constructor(private send: (target: DatabaseResidencyTarget) => Promise<unknown>) {}

  update(targets: DatabaseResidencyTarget[]) {
    const present = new Set(targets.map(target => JSON.stringify([target.workspaceId, target.id])));
    for (const [key, entry] of this.entries) {
      entry.present = present.has(key);
      if (!entry.present) entry.target = { ...entry.target, state: "putAway" };
    }
    for (const target of targets) {
      const key = JSON.stringify([target.workspaceId, target.id]);
      const entry = this.entries.get(key);
      if (entry) { entry.target = target; entry.present = true; }
      else this.entries.set(key, { target, running: false, present: true });
    }
    for (const [key, entry] of this.entries) if (!entry.running) void this.flush(key, entry);
  }

  private async flush(key: string, entry: { target: DatabaseResidencyTarget; applied?: DatabaseResidency; running: boolean; present: boolean }) {
    entry.running = true;
    try {
      while (entry.applied !== entry.target.state) {
        const target = entry.target;
        await this.send(target);
        entry.applied = target.state;
      }
      if (!entry.present && entry.target.state === "putAway") this.entries.delete(key);
    } catch (error) {
      // A later layout retries; avoid a tight loop if the host is unavailable.
      console.error("Could not update database residency", error);
    } finally { entry.running = false; }
  }
}

/** A PDF reader or a document tab, with the plugin whose view it is. */
export type PluginViewer = Viewer & { plugin?: string };
export type ViewerReport = { kind: "residency"; plugin: string; target: string; state: DatabaseResidency };

/** Reports PDF readers' and document tabs' residency to the kernel's ledger, as databases are:
 *  each viewer is a target of its plugin (`org.key.pdf`, `org.key.office`); shown or warm keeps
 *  the plugin loaded, and a viewer put away or closed is reported `putAway` once. Only changes
 *  are sent. */
export class ViewerResidencyReporter {
  private sent = new Map<string, ViewerReport>();
  constructor(private report: (reports: ViewerReport[]) => Promise<unknown> | void) {}

  update(viewers: PluginViewer[], shown: ReadonlySet<string>): ViewerReport[] {
    const cold = new Set(coldViewers(viewers, shown).map((v) => v.id));
    const reports: ViewerReport[] = [];
    const seen = new Set<string>();
    for (const viewer of viewers) {
      if (!viewer.plugin) continue;
      seen.add(viewer.id);
      const state: DatabaseResidency = shown.has(viewer.id) ? "shown" : cold.has(viewer.id) ? "putAway" : "warm";
      const old = this.sent.get(viewer.id);
      if (old && old.state === state && old.plugin === viewer.plugin) continue;
      if (old && old.plugin !== viewer.plugin) reports.push({ ...old, state: "putAway" });
      if (state === "putAway") {
        if (old && old.plugin === viewer.plugin) reports.push({ ...old, state });
        this.sent.delete(viewer.id);
        continue;
      }
      const next: ViewerReport = { kind: "residency", plugin: viewer.plugin, target: viewer.id, state };
      reports.push(next);
      this.sent.set(viewer.id, next);
    }
    for (const [id, old] of this.sent) {
      if (seen.has(id)) continue;
      reports.push({ ...old, state: "putAway" });
      this.sent.delete(id);
    }
    if (reports.length) void Promise.resolve(this.report(reports)).catch(() => undefined);
    return reports;
  }
}
