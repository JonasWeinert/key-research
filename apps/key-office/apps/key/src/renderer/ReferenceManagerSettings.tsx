// Settings for the reference managers set up from the Add sheet, beside Zotero's rows
// (ZoteroSyncSettings.tsx): the EndNote library Key follows, and linked .bib files (JabRef,
// BibDesk), each with a quiet status and ways to update now, pause, and stop. Setting one up
// happens in the Add sheet (AddSheet.tsx). A host without these commands shows nothing.
import { useEffect, useState } from "react";
import type { Invoke } from "./library-api";
import { libraryChanged } from "./library-nav";
import { bibLinks, bibReportLine, endnote, endnoteReportLine, errorText, fileName, isMissingCommand, tidyPath, type BibLink, type EndNoteStatus } from "./reference-managers-api";
import { Group, Row } from "./Settings";
import { ago } from "./zotero-sheet-model";
import "./add-sheet.css";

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
export function bibLinkLine(link: BibLink, now = Date.now()): string {
  if (!link.exists) return "The file is not where it was. Put it back, or unlink it and link it again from its new place.";
  if (link.paused) return "Paused.";
  if (link.message) return link.message;
  const last = link.report ? ` ${bibReportLine(link.report)}.` : "";
  return link.syncedAt ? `In step, last synced ${ago(link.syncedAt, now)}.${last}` : "Waiting for the first sync.";
}

/** Settings › EndNote: the library Key follows (one way, EndNote to Key). */
export function EndNoteSettings({ invoke, workspaceId }: { invoke: Invoke; workspaceId: string }) {
  const api = endnote(invoke, workspaceId);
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

/** Settings › Linked .bib files: JabRef and BibDesk libraries kept in step both ways. */
export function BibLinksSettings({ invoke, workspaceId }: { invoke: Invoke; workspaceId: string }) {
  const api = bibLinks(invoke, workspaceId);
  const { value, missing, reload } = usePolled(() => api.list(), [invoke, workspaceId]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState<{ id: string; text: string }>();
  if (missing || !value) return null;
  const act = async (id: string, name: string, work: () => Promise<unknown>) => {
    setBusy(`${name}:${id}`);
    setError(undefined);
    try {
      await work();
      await reload();
      libraryChanged();
    } catch (e) {
      setError({ id, text: errorText(e) });
    } finally {
      setBusy("");
    }
  };
  const links = value.links ?? [];
  return (
    <Group title="Linked .bib files" footer="For JabRef and BibDesk. Entries changed in the file come to Key; changes made in Key are written to the file where that is switched on for the link.">
      {links.length === 0 && <Row label="Link a .bib file" detail="None linked. Choose Add in the library, then JabRef / BibDesk, to link one." />}
      {links.map((link) => (
        <Row
          key={link.id}
          label={link.name || fileName(link.path)}
          detail={
            <span className="kx-refman-line" data-state={!link.exists || (link.message && !link.paused) ? "error" : undefined} title={link.path}>
              {error?.id === link.id ? error.text : `${tidyPath(link.path)} · ${link.options?.writeBack ? "both ways" : "file to Key only"} · ${bibLinkLine(link)}`}
            </span>
          }
        >
          {!link.paused && link.exists && (
            <button className="kx-settings-button" disabled={!!busy} onClick={() => void act(link.id, "sync", () => api.sync(link.id, true))}>
              {busy === `sync:${link.id}` ? "Syncing…" : "Sync now"}
            </button>
          )}
          <button className="kx-settings-button" disabled={!!busy} onClick={() => void act(link.id, "pause", () => api.update(link.id, { paused: !link.paused }))}>
            {link.paused ? "Resume" : "Pause"}
          </button>
          <button
            className="kx-settings-button"
            disabled={!!busy}
            onClick={() => {
              if (window.confirm(`Unlink “${link.name || fileName(link.path)}”? Its references stay in Key and the file is left as it is.`)) void act(link.id, "unlink", () => api.unlink(link.id));
            }}
          >
            Unlink…
          </button>
        </Row>
      ))}
    </Group>
  );
}
