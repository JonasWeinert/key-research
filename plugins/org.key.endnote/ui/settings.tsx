// org.key.endnote in Settings › This workspace › Reference managers, beside Zotero's rows: the EndNote library Key
// follows, with a quiet status and ways to update now, pause and stop. Setting one up happens in
// the Add sheet's EndNote panel. A host without these commands shows nothing.
import { useEffect, useState } from "react";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { libraryChanged } from "../../../apps/key-office/apps/key/src/renderer/library-nav";
import { errorText, fileName, isMissingCommand, tidyPath, ago } from "../../../apps/key-office/apps/key/src/renderer/reference-managers-api";
import { endnote, endnoteReportLine, type EndNoteStatus } from "./api";
import { Group, Row } from "../../../apps/key-office/apps/key/src/renderer/Settings";
import "../../../apps/key-office/apps/key/src/renderer/add-sheet.css";

/** Reloads every ten seconds while Settings shows the group. */
function usePolled<T>(load: () => Promise<T>, deps: unknown[]) {
  const [value, setValue] = useState<T>();
  const [missing, setMissing] = useState(false);
  const reload = () =>
    load()
      .then((v) => (setValue(v), setMissing(false)))
      .catch((e) => isMissingCommand(e) && setMissing(true));
  useEffect(() => {
    let stopped = false;
    const tick = () => void (!stopped && reload());
    tick();
    const timer = setInterval(tick, 10_000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { value, missing, reload };
}

/** What the EndNote row says under its label. */
export function endnoteLine(status: EndNoteStatus, now = Date.now()): string {
  if (!status.configured) return "Not set up.";
  if (status.enabled === false) return "Paused. Changes made in EndNote meanwhile come across when you resume.";
  if (status.message) return status.message;
  const last = status.report ? ` ${endnoteReportLine(status.report)}.` : "";
  return status.syncedAt ? `Last updated ${ago(status.syncedAt, now)}.${last}` : status.checkedAt ? `Up to date, checked ${ago(status.checkedAt, now)}.` : "Waiting for the first read.";
}
/** Settings › EndNote: the library Key follows (one way, EndNote to Key). */
export function EndNoteSettings({ invoke, workspaceId }: { invoke: Invoke; workspaceId: string }) {
  const api = endnote(workspaceId);
  const { value: status, missing, reload } = usePolled(() => api.status(), [invoke, workspaceId]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  if (missing || !status) return null;
  const act = async (name: string, work: () => Promise<unknown>) => {
    setBusy(name);
    setError("");
    try {
      await work();
      await reload();
      libraryChanged();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy("");
    }
  };
  const paused = status.enabled === false;
  return (
    <Group title="EndNote" footer="Key follows EndNote one way, from EndNote to Key, by reading the library file. Key never changes your EndNote library.">
      {status.configured ? (
        <Row
          label={`Following “${status.name || (status.path ? fileName(status.path) : "EndNote library")}”`}
          detail={
            <span className="kx-refman-line" data-state={status.message && !paused ? "error" : undefined} title={status.path ?? undefined}>
              {error || endnoteLine(status)}
            </span>
          }
        >
          {!paused && (
            <button className="kx-settings-button" disabled={!!busy} onClick={() => void act("check", () => api.sync(true))}>
              {busy === "check" ? "Checking…" : "Check now"}
            </button>
          )}
          <button className="kx-settings-button" disabled={!!busy} onClick={() => void act("pause", () => api.configure({ enabled: paused }))}>
            {paused ? "Resume" : "Pause"}
          </button>
          <button
            className="kx-settings-button"
            disabled={!!busy}
            onClick={() => {
              if (window.confirm("Stop following this EndNote library? What came from EndNote stays in Key.")) void act("stop", () => api.configure({ remove: true }));
            }}
          >
            Stop following…
          </button>
        </Row>
      ) : (
        <Row label="Follow an EndNote library" detail="Not set up. Choose Add in the library, then EndNote, to import a library or keep following it." />
      )}
    </Group>
  );
}

