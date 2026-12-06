// "Update metadata…": what OpenAlex (or Crossref) says now about one or many sources, as
// old → new per field with a checkbox each. Fields the user edited by hand are listed but
// not ticked. Nothing changes until Apply, which is one journaled operation (⌘Z undoes).
// A preprint that has been published since is offered its published version, linked.
// With `conflicts`, the sheet shows instead the values other places gave when the source was
// added again (the source move keeps them rather than writing over the library's): the ticked
// ones are taken as the user's own, the others set aside.
//
// The sheet is the library's field review; the lookups behind "Update metadata…" are
// org.key.metadata's (the seam `org.key.metadata.lookups`), so that mode opens only while it is on
// and the conflicts mode works either way.
import { useEffect, useMemo, useState } from "react";
import { GlobalDrawer } from "../../../apps/key-office/apps/key/src/renderer/GlobalDrawer";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { libraryChanged } from "../../../apps/key-office/apps/key/src/renderer/library-nav";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { valueText, type RefreshProposal } from "./library-hygiene";
import "../../../apps/key-office/apps/key/src/renderer/hygiene.css";
import { Explain } from "../../../apps/key-office/apps/key/src/renderer/explain";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { useSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { MetadataLookups } from "../../org.key.metadata/ui/api";
import { Waiting } from "../../../apps/key-office/apps/key/src/renderer/motion";

const TURNED_OFF = "Metadata is turned off in Settings › Plugins";

const clip = (text: string, max = 160) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

export default function MetadataUpdateSheet({
  invoke,
  workspaceId,
  ids,
  conflicts = false,
  onClose,
  onDone,
}: {
  invoke: Invoke;
  workspaceId: string;
  ids: string[];
  conflicts?: boolean;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [proposals, setProposals] = useState<RefreshProposal[]>();
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [linked, setLinked] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const lookups = useSeam<MetadataLookups>("org.key.metadata.lookups");
  useEffect(() => {
    let live = true;
    const load = conflicts
      ? Promise.all(ids.map((id) => libraryAction("library.source.conflicts", { workspaceId, id }) as Promise<unknown> as Promise<RefreshProposal>))
      : lookups
        ? lookups.action("metadata.preview", { ids, workspaceId })
        : Promise.reject(new Error(TURNED_OFF));
    void load
      .then((list) => {
        if (!live) return;
        setProposals(list);
        setPicked(Object.fromEntries(list.flatMap((p) => p.changes.map((c) => [`${p.id}:${c.field}`, c.selected]))));
      })
      .catch((e) => live && setError(String(e)));
    return () => {
      live = false;
    };
  }, [invoke, workspaceId, ids, conflicts, lookups]);
  const changed = useMemo(() => (proposals ?? []).filter((p) => p.changes.length || p.published), [proposals]);
  const current = (proposals ?? []).filter((p) => !p.error && !p.changes.length && !p.published).length;
  const failed = (proposals ?? []).filter((p) => p.error);
  const count = Object.values(picked).filter(Boolean).length;
  const apply = async () => {
    if (!proposals) return;
    setBusy(true);
    try {
      if (conflicts) {
        let label = "";
        for (const p of proposals) {
          const apply = Object.fromEntries(p.changes.filter((c) => picked[`${p.id}:${c.field}`]).map((c) => [c.field, c.new]));
          const dismiss = p.changes.filter((c) => !picked[`${p.id}:${c.field}`]).map((c) => c.field);
          const op = await libraryAction("library.source.resolveConflicts", { workspaceId, id: p.id, apply, dismiss });
          libraryChanged();
          label ||= op.entry?.label ?? "";
        }
        onDone(label || "Kept the library's details");
        return;
      }
      const items = proposals
        .map((p) => ({ id: p.id, fields: Object.fromEntries(p.changes.filter((c) => picked[`${p.id}:${c.field}`]).map((c) => [c.field, c.new])) }))
        .filter((i) => Object.keys(i.fields).length);
      if (!lookups) throw new Error(TURNED_OFF);
      const op = await lookups.action("metadata.apply", { items, workspaceId });
      libraryChanged();
      onDone(op.entry?.label ?? "Nothing changed");
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };
  const linkPublished = async (p: RefreshProposal) => {
    if (!p.published || !lookups) return;
    const result = await lookups.action("metadata.published.add", { id: p.id, published: p.published, workspaceId });
    setLinked({ ...linked, [p.id]: result.id });
    libraryChanged();
  };
  return (
    <GlobalDrawer onClose={onClose} presentation="sheet" label={conflicts ? "Review details" : "Update metadata"}>
      <div className="key-property-editor kx-metadata-sheet" role="dialog" aria-label={conflicts ? "Review details" : "Update metadata"}>
        <header>
          <h2>{conflicts ? "Review details" : "Update metadata"}</h2>
          <p>
            {conflicts
              ? "Adding this work again from elsewhere gave other values. Tick the ones to take; the library keeps the rest."
              : !proposals
              ? `Looking up ${ids.length === 1 ? "this source" : `${ids.length} sources`} in OpenAlex and Crossref…`
              : changed.length
                ? `${changed.length} ${changed.length === 1 ? "source has" : "sources have"} newer details. Fields you edited by hand are not ticked.`
                : "Everything is up to date."}{" "}
            <Explain help="metadata.update" />
          </p>
          <button className="kx-sheet-close" aria-label="Close" onClick={onClose}>
            <Icon name="close" size={10} />
          </button>
        </header>
        <div className="key-property-body">
          {!proposals && !error && (
            <div className="kx-metadata-wait">
              <Waiting kind="details" size={14} className="kx-spinner" />
              <span>Asking OpenAlex…</span>
            </div>
          )}
          {changed.map((p) => (
            <section key={p.id} className="kx-metadata-source">
              <h3>
                {p.title || "Untitled"}
                <small>{p.via === "ingest" ? "Added again" : p.via === "crossref" ? "Crossref" : p.via === "semantic-scholar" ? "Semantic Scholar" : "OpenAlex"}</small>
              </h3>
              {p.published && (
                <div className="kx-metadata-published">
                  <Icon name="journal" size={13} />
                  <span>
                    {p.published.venue ? `Published in ${p.published.venue}` : "Published since"}
                    {p.published.year ? ` (${p.published.year})` : ""} · {p.published.doi}
                  </span>
                  {linked[p.id] || p.published.sourceId ? (
                    <em>{linked[p.id] ? "Added and linked" : "In your library"}</em>
                  ) : (
                    <button className="kx-page-action" onClick={() => void linkPublished(p)}>
                      Add and link
                    </button>
                  )}
                </div>
              )}
              {p.changes.length > 0 && (
                <ul className="kx-metadata-changes">
                  {p.changes.map((c) => {
                    const key = `${p.id}:${c.field}`;
                    return (
                      <li key={key}>
                        <label>
                          <input type="checkbox" checked={!!picked[key]} onChange={(e) => setPicked({ ...picked, [key]: e.target.checked })} />
                          <span className="kx-metadata-field">
                            {c.label[0].toUpperCase() + c.label.slice(1)}
                            {c.edited && <small title="You set this field by hand">edited by you</small>}
                          </span>
                          <span className="kx-metadata-diff">
                            {valueText(c.old) ? <del>{clip(valueText(c.old))}</del> : <i>empty</i>}
                            <Icon name="arrowRight" size={11} />
                            <ins>{clip(valueText(c.new))}</ins>
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          ))}
          {proposals && (current > 0 || failed.length > 0) && (
            <p className="kx-metadata-rest">
              {current > 0 && `${current} up to date. `}
              {failed.length > 0 && `${failed.length} not found${failed.length === 1 && failed[0].error ? `: ${failed[0].error}` : ""}.`}
            </p>
          )}
          {error && <p className="kx-inline-error">{error}</p>}
        </div>
        <footer className="kx-merge-actions">
          <span className="kx-spacer" />
          <button className="kx-page-action" onClick={onClose}>
            {count ? "Cancel" : "Done"}
          </button>
          {conflicts && !count && changed.length > 0 && (
            <button className="kx-page-action kx-page-action-primary" disabled={busy} onClick={() => void apply()}>
              Keep the library's
            </button>
          )}
          {count > 0 && (
            <button className="kx-page-action kx-page-action-primary" disabled={busy} onClick={() => void apply()}>
              {conflicts ? "Take" : "Apply"} {count} {count === 1 ? "change" : "changes"}
            </button>
          )}
        </footer>
      </div>
    </GlobalDrawer>
  );
}
