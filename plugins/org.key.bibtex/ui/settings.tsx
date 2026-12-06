// org.key.bibtex in Settings › This workspace › Reference managers: linked .bib files (JabRef, BibDesk), each with a
// quiet status and ways to update now, pause and unlink. Linking one happens in the Add sheet's
// .bib panel. A host without these commands shows nothing.
import { useEffect, useState } from "react";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { libraryChanged } from "../../../apps/key-office/apps/key/src/renderer/library-nav";
import { errorText, fileName, isMissingCommand, tidyPath, ago } from "../../../apps/key-office/apps/key/src/renderer/reference-managers-api";
import { bibLinks, bibReportLine, type BibLink } from "./api";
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

export function bibLinkLine(link: BibLink, now = Date.now()): string {
  if (!link.exists) return "The file is not where it was. Put it back, or unlink it and link it again from its new place.";
  if (link.paused) return "Paused.";
  if (link.message) return link.message;
  const last = link.report ? ` ${bibReportLine(link.report)}.` : "";
  return link.syncedAt ? `In step, last synced ${ago(link.syncedAt, now)}.${last}` : "Waiting for the first sync.";
}

/** Settings › Linked .bib files: JabRef and BibDesk libraries kept in step both ways. */
export function BibLinksSettings({ invoke, workspaceId }: { invoke: Invoke; workspaceId: string }) {
  const api = bibLinks(workspaceId);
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
