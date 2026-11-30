// The Add sheet's right side once a reference manager is chosen: what Key can do with that
// app, and the way in. Zotero opens its own sheet (import, or sync through the plugin);
// EndNote is read from its library file, once or from now on; JabRef and BibDesk keep their
// library in a .bib file Key can link; Mendeley and the others export a file to drop here.
// The EndNote and .bib commands (reference-managers-api.ts) may be missing from the host:
// each panel then says so and offers the file route instead.
import { Button } from "@key/design-system";
import { libraryAction } from "./actions-library";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { bridge, type AppInfo, type Collection, type Invoke, type ZoteroStatus, type ZoteroSyncStatus } from "./library-api";
import { libraryChanged } from "./library-nav";
import {
  bibLinks,
  bibReportLine,
  DEFAULT_BIB_OPTIONS,
  DEFAULT_ENDNOTE_OPTIONS,
  endnote,
  endnoteReportLine,
  errorText,
  fileName,
  isMissingCommand,
  plural,
  tidyPath,
  unavailable,
  type BibLink,
  type BibLinkOptions,
  type EndNoteLibrary,
  type EndNoteOptions,
  type EndNotePreview,
  type EndNoteReport,
  type EndNoteStatus,
  type SyncProgress,
} from "./reference-managers-api";
import { ago, syncLine, type Mode } from "./zotero-sheet-model";
import { shellUi } from "./actions-shell";

export type ManagerId = "zotero" | "endnote" | "bib" | "mendeley" | "other";
/** The tiles, in order: a short badge (initials, never a logo), a name and what Key offers. */
export const MANAGERS: { id: ManagerId; badge: string; name: string; detail: string }[] = [
  { id: "zotero", badge: "Z", name: "Zotero", detail: "Import, or keep in sync" },
  { id: "endnote", badge: "EN", name: "EndNote", detail: "Import, or keep following" },
  { id: "bib", badge: ".bib", name: "JabRef / BibDesk", detail: "Link your .bib file" },
  { id: "mendeley", badge: "M", name: "Mendeley", detail: "Export, then drop the file" },
  { id: "other", badge: "···", name: "Other reference managers", detail: "Citavi, Paperpile, Papers, RefWorks…" },
];

export interface PanelProps {
  invoke: Invoke;
  workspaceId: string;
  collectionId?: string;
  /** A dropped EndNote library or .bib file the panel starts from. */
  path?: string;
  /** Opens the Zotero sheet (the Add sheet closes). */
  onZotero: (mode?: Mode) => void;
  /** Opens the import preview for an exported file (the Add sheet closes). */
  onImportFile: (path?: string) => void;
  onBusy: (busy: boolean) => void;
}

const BIB_EXPORT_EXTENSIONS = ["bib", "bibtex", "ris", "xml", "enw", "nbib", "json", "csv", "tsv", "txt"];
const when = (at?: number | null) => (at ? ago(at, Date.now()) : "");

/** Numbered steps for a file route. */
function Steps({ children }: { children: ReactNode }) {
  return <ol className="kx-add-steps">{children}</ol>;
}
function Note({ children, tone }: { children: ReactNode; tone?: "warn" }) {
  return (
    <p className="kx-add-note" data-tone={tone}>
      {children}
    </p>
  );
}
function Toggle({ label, detail, checked, onChange, disabled }: { label: string; detail?: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  return (
    <label className="kx-form-row kx-add-toggle">
      <span>
        {label}
        {detail && <small>{detail}</small>}
      </span>
      <input type="checkbox" className="kx-switch" aria-label={label} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}
/** "Choose exported file…": any export goes to the import preview, whatever its extension. */
function ChooseExported({ onImportFile, primary = true }: { onImportFile: PanelProps["onImportFile"]; primary?: boolean }) {
  return (
    <Button
      type="button"
      variant={primary ? "primary" : undefined}
      onClick={async () => {
        const path = await shellUi.choosePath({ mode: "open", title: "Choose the exported file", extensions: BIB_EXPORT_EXTENSIONS });
        if (path) onImportFile(path);
      }}
    >
      Choose exported file…
    </Button>
  );
}

// ── Zotero ────────────────────────────────────────────────────────────────────

function ZoteroPanel({ invoke, workspaceId, onZotero }: PanelProps) {
  const [info, setInfo] = useState<AppInfo>();
  const [sync, setSync] = useState<ZoteroSyncStatus>();
  const [imported, setImported] = useState<ZoteroStatus>();
  useEffect(() => {
    let live = true;
    void bridge()
      .appSettings?.()
      .then((s) => live && setInfo(s.info))
      .catch(() => {});
    void (libraryAction("library.zotero.pluginStatus", { workspaceId }) as Promise<ZoteroSyncStatus>)
      .then((s) => live && setSync(s))
      .catch(() => {});
    void (libraryAction("library.zotero.status", { workspaceId }) as Promise<ZoteroStatus>)
      .then((s) => live && setImported(s))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [invoke, workspaceId]);
  const missing = info ? !info.zoteroFound : false;
  const configured = !!sync?.configured;
  return (
    <>
      <p>Key reads your Zotero library on this Mac: items, collections, notes, highlights and PDFs. Import copies it once. Keeping in sync follows what you change in Zotero from then on.</p>
      {configured && (
        <p className="kx-add-status" role="status" data-state={sync!.paused ? "paused" : (sync!.connection ?? "ok")}>
          <strong>In sync with Zotero.</strong> {syncLine(sync!)}
        </p>
      )}
      {!configured && imported?.at && (
        <p className="kx-add-status" role="status">
          Last imported {when(imported.at)}.
        </p>
      )}
      {missing && <Note tone="warn">No Zotero library was found on this Mac. Install Zotero and open it once, then come back.</Note>}
      <div className="kx-form-group kx-add-choices">
        <div className="kx-form-row kx-add-choice">
          <span>
            Import once
            <small>Copies everything, chosen collections or chosen papers now. Importing again later updates what came across.</small>
          </span>
          <Button type="button" variant={configured ? undefined : "primary"} disabled={missing} onClick={() => onZotero("import")}>
            {imported?.at ? "Import again…" : "Import…"}
          </Button>
        </div>
        <div className="kx-form-row kx-add-choice">
          <span>
            Keep in sync
            <small>Follows what you add, change, move and delete in Zotero, through the small Key Sync plugin Key installs for you.</small>
          </span>
          {configured ? (
            <Button type="button" onClick={() => onZotero()}>
              Manage…
            </Button>
          ) : (
            <Button type="button" disabled={missing} onClick={() => onZotero("sync")}>
              Set up…
            </Button>
          )}
        </div>
      </div>
      <Note>Key only reads from Zotero unless you turn on sending changes back in Settings.</Note>
    </>
  );
}

// ── EndNote ───────────────────────────────────────────────────────────────────

function EndNotePanel({ invoke, workspaceId, path: dropped, onImportFile, onBusy }: PanelProps) {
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
          {progress && progress.total > 0 ? <progress max={progress.total} value={progress.done} /> : <progress />}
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

// ── JabRef / BibDesk: a linked .bib file ──────────────────────────────────────

function BibPanel({ invoke, workspaceId, collectionId, path: dropped, onImportFile, onBusy }: PanelProps) {
  const api = bibLinks(workspaceId);
  const [links, setLinks] = useState<BibLink[]>();
  const [missing, setMissing] = useState(false);
  const [path, setPath] = useState(dropped ?? "");
  const [collections, setCollections] = useState<Collection[]>([]);
  const [target, setTarget] = useState(collectionId ?? "");
  const [options, setOptions] = useState<BibLinkOptions>(DEFAULT_BIB_OPTIONS);
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState("");
  const [error, setError] = useState("");
  const load = () =>
    api
      .list()
      .then((out) => setLinks(out?.links ?? []))
      .catch((e) => {
        setLinks([]);
        if (isMissingCommand(e)) setMissing(true);
        else setError(errorText(e));
      });
  useEffect(() => {
    void load();
    void invoke<Collection[]>("store_collections", {}, workspaceId)
      .then((all) => setCollections(all ?? []))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoke, workspaceId]);
  useEffect(() => {
    if (dropped) setPath(dropped);
  }, [dropped]);
  useEffect(() => onBusy(running), [running, onBusy]);

  const choose = async () => {
    const chosen = await shellUi.choosePath({ mode: "open", title: "Choose a .bib file", extensions: ["bib", "bibtex"], filterName: "BibTeX files" });
    if (chosen) {
      setPath(chosen);
      setDone("");
    }
  };
  const link = async () => {
    setRunning(true);
    setError("");
    setDone("");
    try {
      const made = await api.link(path, target || null, options);
      const out = await api.sync(made.id, true).catch(() => undefined);
      const report = out?.links.find((l) => l.id === made.id)?.report;
      setDone(`Linked “${made.name || fileName(path)}”.${report ? ` ${bibReportLine(report)}.` : ""}`);
      setPath("");
      libraryChanged();
      await load();
    } catch (e) {
      if (isMissingCommand(e)) setMissing(true);
      else setError(errorText(e));
    } finally {
      setRunning(false);
    }
  };
  const syncNow = async (id: string) => {
    setRunning(true);
    setError("");
    try {
      await api.sync(id, true);
      libraryChanged();
      await load();
    } catch (e) {
      setError(unavailable(e, "Linking a .bib file"));
    } finally {
      setRunning(false);
    }
  };

  const intro = <p>JabRef and BibDesk keep your library in a .bib file. Link that file and Key keeps both in step: entries you change there come to Key, and changes you make in Key are written back to the file.</p>;
  if (missing)
    return (
      <>
        <p>JabRef and BibDesk keep your library in a .bib file. Linking it so both stay in step is not available in this version of Key yet. You can import the file once instead.</p>
        <div className="kx-add-actions">
          <Button type="button" variant="primary" onClick={() => (path ? onImportFile(path) : void shellUi.choosePath({ mode: "open", title: "Choose a .bib file", extensions: ["bib", "bibtex"], filterName: "BibTeX files" }).then((p) => p && onImportFile(p)))}>
            Import a .bib file…
          </Button>
        </div>
      </>
    );
  return (
    <>
      {intro}
      {!!links?.length && (
        <section className="kx-form-section" aria-labelledby="kx-add-bib-linked">
          <h4 id="kx-add-bib-linked">Linked files</h4>
          <div className="kx-form-group">
            {links.map((l) => (
              <div key={l.id} className="kx-form-row kx-add-choice" data-state={!l.exists ? "error" : l.paused ? "paused" : "ok"}>
                <span>
                  {l.name || fileName(l.path)}
                  <small title={l.path}>
                    {!l.exists ? "The file is not where it was. " : l.paused ? "Paused. " : ""}
                    {l.message || (l.syncedAt ? `In step, last synced ${when(l.syncedAt)}` : tidyPath(l.path))}
                  </small>
                </span>
                <Button type="button" disabled={running || !l.exists} onClick={() => void syncNow(l.id)}>
                  Sync now
                </Button>
              </div>
            ))}
          </div>
        </section>
      )}
      <section className="kx-form-section" aria-labelledby="kx-add-bib-new">
        <h4 id="kx-add-bib-new">{links?.length ? "Link another file" : "Link a file"}</h4>
        <div className="kx-form-group">
          <div className="kx-form-row kx-add-choice">
            <span>
              {path ? fileName(path) : "No file chosen"}
              {path && <small title={path}>{tidyPath(path)}</small>}
            </span>
            <Button type="button" disabled={running} onClick={() => void choose()}>
              {path ? "Change…" : "Choose a .bib file…"}
            </Button>
          </div>
          <label className="kx-form-row">
            <span>Keep its references in</span>
            <select className="kui-select" aria-label="Collection" value={target} disabled={running} onChange={(e) => setTarget(e.target.value)}>
              <option value="">The library, no collection</option>
              {collections.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <Toggle label="Write changes made in Key to the file" detail="Fields you edit in Key are saved to the same entry in the .bib file." checked={options.writeBack} disabled={running} onChange={(writeBack) => setOptions({ ...options, writeBack })} />
          <Toggle label="Add references made in Key to the file" detail={target ? "New references in this collection become entries in the file." : "New references in the library become entries in the file."} checked={options.addNew} disabled={running || !options.writeBack} onChange={(addNew) => setOptions({ ...options, addNew })} />
          <Toggle label="Remove what is deleted from the file" detail="An entry deleted in JabRef or BibDesk is removed from Key as well." checked={options.removeDeleted} disabled={running} onChange={(removeDeleted) => setOptions({ ...options, removeDeleted })} />
        </div>
      </section>
      {done && (
        <p className="kx-add-status" role="status" data-state="ok">
          {done}
        </p>
      )}
      {error && <p className="kx-inline-error">{error}</p>}
      <div className="kx-add-actions">
        <Button type="button" disabled={running} onClick={() => (path ? onImportFile(path) : void shellUi.choosePath({ mode: "open", title: "Choose a .bib file", extensions: ["bib", "bibtex"], filterName: "BibTeX files" }).then((p) => p && onImportFile(p)))}>
          Import once instead…
        </Button>
        <Button type="button" variant="primary" disabled={!path || running} onClick={() => void link()}>
          {running ? "Linking…" : "Link file"}
        </Button>
      </div>
    </>
  );
}

// ── Mendeley and the others: export a file ────────────────────────────────────

function MendeleyPanel({ onImportFile }: PanelProps) {
  return (
    <>
      <p>Mendeley has no library file Key can read, so the way across is an export.</p>
      <Steps>
        <li>In Mendeley Reference Manager, open All References and select the references you want.</li>
        <li>
          Choose <b>Export</b> in the bar that appears above the list, or <b>File › Export All</b> for the whole library.
        </li>
        <li>
          Pick <b>BibTeX</b>, <b>RIS</b> or <b>EndNote XML</b> and save the file.
        </li>
        <li>Drop the saved file here, or choose it below.</li>
      </Steps>
      <Note>Mendeley’s export holds the references, not the PDFs. Add the PDFs afterwards by dropping them here.</Note>
      <div className="kx-add-actions">
        <ChooseExported onImportFile={onImportFile} />
      </div>
    </>
  );
}

const OTHERS: { name: string; steps: ReactNode }[] = [
  {
    name: "Citavi",
    steps: (
      <>
        <b>File › Export › Export…</b>, choose the references, then <b>RIS</b> or <b>BibTeX</b> and <b>Save to text file</b>. In Citavi Web: <b>More › Export › Save as text file</b>.
      </>
    ),
  },
  {
    name: "Paperpile",
    steps: (
      <>
        <b>Settings › Data and files › Export data</b>, or the three-dot menu in the sidebar and <b>Export</b>. Pick <b>BibTeX</b> or <b>RIS</b>.
      </>
    ),
  },
  {
    name: "Papers (ReadCube)",
    steps: (
      <>
        Select the references, right-click and export them as <b>BibTeX</b> (.bib) or <b>RIS</b> (.ris).
      </>
    ),
  },
  {
    name: "RefWorks",
    steps: (
      <>
        <b>Share › Export references</b>, then <b>RIS Format</b> or <b>BibTeX</b>.
      </>
    ),
  },
  {
    name: "EndNote Online",
    steps: (
      <>
        <b>Format › Export References</b>, choose the export style <b>RefMan (RIS) Export</b> and save. It saves a .txt file: use Choose exported file below.
      </>
    ),
  },
  {
    name: "Anything else",
    steps: <>Look for Export in the File or Share menu and pick RIS or BibTeX. EndNote XML, CSL-JSON, .enw, .nbib and CSV files work too.</>,
  },
];

function OtherPanel({ onImportFile }: PanelProps) {
  return (
    <>
      <p>Any reference manager that can export a file works. Prefer RIS or BibTeX: they carry the most across.</p>
      <dl className="kx-add-others">
        {OTHERS.map((o) => (
          <div key={o.name}>
            <dt>{o.name}</dt>
            <dd>{o.steps}</dd>
          </div>
        ))}
      </dl>
      <Note>PDFs travel separately unless the export includes their file paths. Add them afterwards by dropping them here.</Note>
      <div className="kx-add-actions">
        <ChooseExported onImportFile={onImportFile} />
      </div>
    </>
  );
}

const PANELS: Record<ManagerId, { title: string; body: (props: PanelProps) => ReactNode }> = {
  zotero: { title: "Zotero", body: ZoteroPanel },
  endnote: { title: "Import or keep following an EndNote library", body: EndNotePanel },
  bib: { title: "Link your .bib file", body: BibPanel },
  mendeley: { title: "Bring your library from Mendeley", body: MendeleyPanel },
  other: { title: "Other reference managers", body: OtherPanel },
};

/** The chosen manager's panel: a way back to the drop zone, its heading (focused when the
 *  panel opens, so a screen reader says where it is) and its body. */
export function ManagerPanel({ manager, onBack, ...props }: PanelProps & { manager: ManagerId; onBack: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), [manager]);
  const { title, body: Body } = PANELS[manager];
  return (
    <section className="kx-add-panel" id="kx-add-side" data-manager={manager} aria-labelledby="kx-add-panel-title">
      <header>
        <button type="button" className="kx-add-back" onClick={onBack}>
          <span aria-hidden="true">‹</span> Files
        </button>
        <h3 id="kx-add-panel-title" ref={heading} tabIndex={-1}>
          {title}
        </h3>
      </header>
      <div className="kx-add-panel-body">
        <Body {...props} />
      </div>
    </section>
  );
}
