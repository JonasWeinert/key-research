// org.key.bibtex's panel in the Add sheet: JabRef and BibDesk keep their library in a .bib file,
// which Key links and keeps in sync both ways (or imports once).
import { Button } from "../../../apps/key-office/packages/design-system/src";
import { useEffect, useState } from "react";
import { type Collection } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { libraryChanged } from "../../../apps/key-office/apps/key/src/renderer/library-nav";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { errorText, fileName, isMissingCommand, tidyPath, unavailable, ago } from "../../../apps/key-office/apps/key/src/renderer/reference-managers-api";
import { Toggle, type PanelProps } from "../../../apps/key-office/apps/key/src/renderer/contributions/add-managers";
import { bibLinks, bibReportLine, DEFAULT_BIB_OPTIONS, type BibLink, type BibLinkOptions } from "./api";

const when = (at?: number | null) => (at ? ago(at, Date.now()) : "");

export function BibPanel({ invoke, workspaceId, collectionId, path: dropped, onImportFile, onBusy }: PanelProps) {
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
