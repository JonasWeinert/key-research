// org.key.endnote's panel in the Add sheet: EndNote has no API, so Key reads the library's file,
// once (import) or from now on (follow). A dropped .enl library opens here.
import { Button } from "../../../apps/key-office/packages/design-system/src";
import { useEffect, useState } from "react";
import { libraryChanged } from "../../../apps/key-office/apps/key/src/renderer/library-nav";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { errorText, fileName, isMissingCommand, plural, tidyPath, unavailable, type SyncProgress, ago } from "../../../apps/key-office/apps/key/src/renderer/reference-managers-api";
import { Steps, Note, Toggle, ChooseExported, type PanelProps } from "../../../apps/key-office/apps/key/src/renderer/contributions/add-managers";
import { DEFAULT_ENDNOTE_OPTIONS, endnote, endnoteReportLine, type EndNoteLibrary, type EndNoteOptions, type EndNotePreview, type EndNoteReport, type EndNoteStatus } from "./api";
import { ProgressBar, ProgressSpines } from "../../../apps/key-office/apps/key/src/renderer/motion";

const when = (at?: number | null) => (at ? ago(at, Date.now()) : "");

export function EndNotePanel({ invoke, workspaceId, path: dropped, onImportFile, onBusy }: PanelProps) {
  const api = endnote(workspaceId);
  const [libraries, setLibraries] = useState<EndNoteLibrary[]>();
  const [status, setStatus] = useState<EndNoteStatus>();
  /** The host has no EndNote commands (yet): only the file route is offered. */
  const [missing, setMissing] = useState(false);
  const [path, setPath] = useState(dropped ?? "");
  const [preview, setPreview] = useState<EndNotePreview>();
  const [reading, setReading] = useState(false);
  const [options, setOptions] = useState<EndNoteOptions>(DEFAULT_ENDNOTE_OPTIONS);
  const [running, setRunning] = useState<"import" | "follow" | "check">();
  const [progress, setProgress] = useState<SyncProgress>();
  const [report, setReport] = useState<{ report: EndNoteReport; followed: boolean }>();
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    void api
      .libraries()
      .then((found) => {
        if (!live) return;
        setLibraries(found?.libraries ?? []);
        setPath((current) => current || found?.libraries?.[0]?.path || "");
      })
      .catch((e) => {
        if (!live) return;
        setLibraries([]);
        if (isMissingCommand(e)) setMissing(true);
        else setError(errorText(e));
      });
    void api
      .status()
      .then((s) => {
        if (!live) return;
        setStatus(s);
        if (s?.options) setOptions(s.options);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoke, workspaceId]);
  useEffect(() => {
    if (dropped) setPath(dropped);
  }, [dropped]);
  // The chosen library's counts.
  useEffect(() => {
    setPreview(undefined);
    if (!path || missing) return;
    let live = true;
    setReading(true);
    setError("");
    void api
      .preview(path)
      .then((p) => live && setPreview(p))
      .catch((e) => {
        if (!live) return;
        if (isMissingCommand(e)) setMissing(true);
        else setError(errorText(e));
      })
      .finally(() => live && setReading(false));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, missing, invoke, workspaceId]);
  useEffect(() => onBusy(!!running), [running, onBusy]);

  const run = async (what: "import" | "follow" | "check") => {
    setRunning(what);
    setError("");
    setReport(undefined);
    setProgress(undefined);
    const timer = setInterval(() => {
      void api
        .progress()
        .then((p) => p && setProgress(p))
        .catch(() => {});
    }, 300);
    try {
      if (what === "import") {
        setReport({ report: await api.import(path, options), followed: false });
      } else {
        if (what === "follow") setStatus(await api.configure({ path, options, enabled: true }));
        const out = await api.sync(true);
        if (out?.report) setReport({ report: out.report, followed: true });
        else if (out?.message) setError(out.message);
        setStatus(await api.status().catch(() => status));
      }
      libraryChanged();
    } catch (e) {
      setError(unavailable(e, "Following an EndNote library"));
    } finally {
      clearInterval(timer);
      setRunning(undefined);
    }
  };
  const choose = async () => {
    const chosen = await shellUi.choosePath({ mode: "open", title: "Choose an EndNote library", extensions: ["enl", "enlp"], filterName: "EndNote libraries" });
    if (chosen) setPath(chosen);
  };

  const oneWay = (
    <Note>
      Key follows EndNote one way, from EndNote to Key, by reading the library file. Key never changes your EndNote library.
    </Note>
  );
  if (missing)
    return (
      <>
        <p>Reading an EndNote library directly is not available in this version of Key yet. You can still bring it across as a file:</p>
        <Steps>
          <li>In EndNote, click All References (or select the references you want).</li>
          <li>
            Choose <b>File › Export</b>, set the file type to <b>XML</b> and save.
          </li>
          <li>Drop the saved file here, or choose it below.</li>
        </Steps>
        <Note>The export holds the references only. Add the PDFs afterwards by dropping them here.</Note>
        <div className="kx-add-actions">
          <ChooseExported onImportFile={onImportFile} />
        </div>
      </>
    );
  const known = libraries ?? [];
  const listed = path && !known.some((l) => l.path === path) ? [{ path, name: fileName(path) } as EndNoteLibrary, ...known] : known;
  const following = status?.configured && status.path;
  return (
    <>
      <p>Import an EndNote library once, or keep following it: Key then picks up what you add and change in EndNote.</p>
      {following && (
        <p className="kx-add-status" role="status" data-state={status!.enabled === false ? "paused" : status!.message ? "error" : "ok"}>
          <strong>Following “{status!.name || fileName(status!.path!)}”.</strong>{" "}
          {status!.enabled === false ? "Paused." : status!.message || (status!.syncedAt ? `Last updated ${when(status!.syncedAt)}.` : "Waiting for the first read.")}{" "}
          <button type="button" className="kx-add-link" disabled={!!running} onClick={() => void run("check")}>
            {running === "check" ? "Checking…" : "Check now"}
          </button>
        </p>
      )}
      <section className="kx-form-section" aria-labelledby="kx-add-endnote-libraries">
        <h4 id="kx-add-endnote-libraries">Library</h4>
        <div className="kx-form-group" role="radiogroup" aria-labelledby="kx-add-endnote-libraries">
          {libraries === undefined ? (
            <div className="kx-form-row kx-add-empty" aria-busy="true">
              Looking for EndNote libraries…
            </div>
          ) : listed.length === 0 ? (
            <div className="kx-form-row kx-add-empty">No EndNote library was found in the usual places.</div>
          ) : (
            listed.map((l) => (
              <label key={l.path} className="kx-form-row kx-add-library">
                <input type="radio" name="kx-add-endnote-library" checked={path === l.path} disabled={!!running} onChange={() => setPath(l.path)} />
                <span>
                  {l.name}
                  <small title={l.path}>
                    {tidyPath(l.path)}
                    {l.modifiedAt ? ` · changed ${when(l.modifiedAt)}` : ""}
                  </small>
                </span>
              </label>
            ))
          )}
        </div>
        <div className="kx-add-under">
          <span role="status" aria-live="polite">
            {reading
              ? "Reading the library…"
              : preview
                ? [plural(preview.references, "reference"), preview.files ? plural(preview.files, "file") : "", preview.groups.length ? plural(preview.groups.length, "group") : ""].filter(Boolean).join(" · ")
                : ""}
          </span>
          <button type="button" className="kx-add-link" disabled={!!running} onClick={() => void choose()}>
            Choose another library…
          </button>
        </div>
      </section>
      <section className="kx-form-section" aria-labelledby="kx-add-endnote-bring">
        <h4 id="kx-add-endnote-bring">Bring along</h4>
        <div className="kx-form-group">
          <Toggle label="PDFs and other files" checked={options.attachments} disabled={!!running} onChange={(attachments) => setOptions({ ...options, attachments })} />
          <Toggle label="Notes" checked={options.notes} disabled={!!running} onChange={(notes) => setOptions({ ...options, notes })} />
          <Toggle label="Groups, as collections" checked={options.mirrorGroups} disabled={!!running} onChange={(mirrorGroups) => setOptions({ ...options, mirrorGroups })} />
        </div>
      </section>
      {oneWay}
      {running && running !== "check" && (
        <div className="kx-add-progress" aria-live="polite">
          <strong>{progress ? `${progress.stage}…` : running === "import" ? "Importing…" : "Reading the library…"}</strong>
          {progress && progress.total > 0 ? <ProgressSpines value={progress.done / progress.total} aria-label="Import" /> : <ProgressBar aria-label="Import" />}
        </div>
      )}
      {report && (
        <div className="kx-add-status" role="status" data-state="ok">
          <strong>{report.followed ? "Following this library." : "Imported."}</strong> {endnoteReportLine(report.report)}
          {report.report.conflicts?.length > 0 && (
            <details className="kx-add-conflicts">
              <summary>{plural(report.report.conflictCount || report.report.conflicts.length, "edit")} made in Key kept over EndNote’s</summary>
              <ul>
                {report.report.conflicts.map((c, i) => (
                  <li key={i}>
                    <strong>{c.title || "Untitled"}</strong> · {c.what}
                    <small>{c.detail}</small>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
      {error && <p className="kx-inline-error">{error}</p>}
      <div className="kx-add-actions">
        <Button type="button" disabled={!path || !!running || reading} onClick={() => void run("import")}>
          {running === "import" ? "Importing…" : "Import once"}
        </Button>
        <Button type="button" variant="primary" disabled={!path || !!running || reading} onClick={() => void run("follow")}>
          {running === "follow" ? "Starting…" : following && status!.path === path ? "Save and update" : "Keep following"}
        </Button>
      </div>
    </>
  );
}
