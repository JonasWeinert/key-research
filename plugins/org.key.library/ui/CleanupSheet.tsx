// "Clean up fields…": values in the wrong shape (an issue holding the volume and year, labelled
// volumes, issues and pages, DOIs written as links, stray spaces in titles), as old → new per
// field with a checkbox each, all ticked. Key works the fixes out (key-store cleanup.rs,
// `library.cleanup.list`); nothing changes until Apply, which sends only the ticked fields and is
// one journaled step (⌘Z undoes).
import { useEffect, useMemo, useState } from "react";
import { GlobalDrawer } from "../../../apps/key-office/apps/key/src/renderer/GlobalDrawer";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { libraryChanged } from "../../../apps/key-office/apps/key/src/renderer/library-nav";
import { SheetFooter, SheetHeader } from "../../../apps/key-office/apps/key/src/renderer/sheet";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { valueText, type CleanupPick, type CleanupReport } from "./library-hygiene";
import "../../../apps/key-office/apps/key/src/renderer/hygiene.css";
import { Waiting } from "../../../apps/key-office/apps/key/src/renderer/motion";

const clip = (text: string, max = 160) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** The picks to send: per source, the ticked fields (sources with none ticked are left out). */
export function cleanupPicks(report: CleanupReport, picked: Record<string, boolean>): CleanupPick[] {
  return report.proposals
    .map((p) => ({ id: p.id, fields: p.changes.filter((c) => picked[`${p.id}:${c.field}`]).map((c) => c.field) }))
    .filter((p) => p.fields.length > 0);
}

export function CleanupSheet({ workspaceId, ids, onClose, onDone }: { workspaceId: string; ids?: string[]; onClose: () => void; onDone: (message: string) => void }) {
  const [report, setReport] = useState<CleanupReport>();
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void libraryAction("library.cleanup.list", { workspaceId, ids: ids ?? null })
      .then((r) => {
        if (!live) return;
        setReport(r);
        setPicked(Object.fromEntries(r.proposals.flatMap((p) => p.changes.map((c) => [`${p.id}:${c.field}`, true]))));
      })
      .catch((e) => live && setError(String(e)));
    return () => {
      live = false;
    };
  }, [workspaceId, ids]);
  const picks = useMemo(() => (report ? cleanupPicks(report, picked) : []), [report, picked]);
  const count = picks.reduce((n, p) => n + p.fields.length, 0);
  const total = report?.proposals.reduce((n, p) => n + p.changes.length, 0) ?? 0;
  const setAll = (on: boolean) => setPicked(Object.fromEntries(Object.keys(picked).map((k) => [k, on])));
  const apply = async () => {
    setBusy(true);
    setError("");
    try {
      const op = await libraryAction("library.cleanup.apply", { workspaceId, picks });
      libraryChanged();
      onDone(op.entry?.label ?? "Nothing changed");
    } catch (e) {
      setError(String(e).replace(/^Error: (Error invoking remote method '[^']+': )?(Error: )?/, ""));
    } finally {
      setBusy(false);
    }
  };
  const subtitle = !report
    ? error
      ? "Could not look through the library."
      : "Looking through the library…"
    : report.count
      ? `${report.count.toLocaleString()} ${report.count === 1 ? "source has" : "sources have"} fields in the wrong shape${report.count > report.proposals.length ? ` (the first ${report.proposals.length.toLocaleString()} are shown)` : ""}. Untick what should stay as it is.`
      : "Every field looks right.";
  return (
    <GlobalDrawer onClose={onClose} presentation="sheet" label="Clean up fields">
      <div className="key-property-editor kx-metadata-sheet kx-cleanup-sheet" role="dialog" aria-label="Clean up fields">
        <SheetHeader title="Clean up fields" subtitle={subtitle} onClose={onClose} />
        <div className="key-property-body">
          {!report && !error && (
            <div className="kx-metadata-wait">
              <Waiting size={14} className="kx-spinner" />
              <span>Reading fields…</span>
            </div>
          )}
          {report?.proposals.map((p) => (
            <section key={p.id} className="kx-metadata-source">
              <h3>
                {p.title || "Untitled"}
                <small>{p.reason}</small>
              </h3>
              <ul className="kx-metadata-changes">
                {p.changes.map((c) => {
                  const key = `${p.id}:${c.field}`;
                  return (
                    <li key={key}>
                      <label>
                        <input type="checkbox" checked={!!picked[key]} onChange={(e) => setPicked({ ...picked, [key]: e.target.checked })} />
                        <span className="kx-metadata-field">{c.label}</span>
                        <span className="kx-metadata-diff">
                          {valueText(c.old) ? <del>{clip(valueText(c.old))}</del> : <i>empty</i>}
                          <Icon name="arrowRight" size={11} />
                          {valueText(c.new) ? <ins>{clip(valueText(c.new))}</ins> : <i>empty</i>}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          {report && report.count === 0 && (
            <div className="kx-merge-empty">
              <Icon name="check" size={18} />
              <span>Volumes, issues, pages, DOIs and titles are in the shape citations need.</span>
            </div>
          )}
          {error && <p className="kx-inline-error">{error}</p>}
        </div>
        <SheetFooter
          leading={
            total > 0 ? (
              <button type="button" className="kx-page-action" onClick={() => setAll(count < total)}>
                {count < total ? "Tick all" : "Untick all"}
              </button>
            ) : undefined
          }
        >
          <button type="button" className="kx-page-action" onClick={onClose}>
            {count ? "Cancel" : "Done"}
          </button>
          {count > 0 && (
            <button type="button" className="kx-page-action kx-page-action-primary" disabled={busy} onClick={() => void apply()}>
              Apply {count} {count === 1 ? "change" : "changes"}
            </button>
          )}
        </SheetFooter>
      </div>
    </GlobalDrawer>
  );
}
