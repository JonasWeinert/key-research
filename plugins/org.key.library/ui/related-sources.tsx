// A source page's related sources, the library's: linked by hand (both ways, undoable), and what
// the library knows on its own (what it cites, what cites it, other versions). Split from the
// reading list's UI when that became org.key.reading; related sources stay on while it is off.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useDismiss } from "@key-reader/ui/dismiss";
import { useAnchoredOverlay } from "@key/design-system/anchored";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { hasItemDrag, readItemDrag } from "./item-links";
import { shortCreators, type Invoke, type Source } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { libraryChanged, onLibraryChanged } from "../../../apps/key-office/apps/key/src/renderer/library-nav";
import { SourceListItem } from "./source-list";
import "../../../apps/key-office/apps/key/src/renderer/entity.css";
import "./related-sources.css";

interface Related {
  manual: Source[];
  cites: Source[];
  citedBy: Source[];
  versions: Source[];
}

/** A source page's related sources: linked by hand (add with the picker, or drop a source
 *  here), and those the library knows of: what it cites, what cites it, other versions. */
export function RelatedSources({ invoke, workspaceId, source }: { invoke: Invoke; workspaceId: string; source: Source }) {
  const [picking, setPicking] = useState<HTMLElement>();
  const [related, setRelated] = useState<Related>();
  const [dropping, setDropping] = useState(false);
  const load = useCallback(() => {
    void libraryAction("library.relation.list", { id: source.id, workspaceId })
      .then(setRelated)
      .catch(() => {});
  }, [invoke, workspaceId, source.id]);
  useEffect(load, [load]);
  useEffect(() => onLibraryChanged(load), [load]);
  const link = async (other: string, linked = true) => {
    if (other === source.id) return;
    await libraryAction("library.relation.link", { a: source.id, b: other, linked, workspaceId });
    libraryChanged();
    toast(linked ? "Linked as related" : "No longer related", () => void libraryAction("history.undo", { workspaceId }).then(() => libraryChanged()));
  };
  const group = (title: string, list: Source[] | undefined, removable = false, empty?: ReactNode) =>
    (list?.length || empty) && (
      <div className="kx-related-group" key={title}>
        <h3>
          {title}
          {list?.length ? <small>{list.length}</small> : null}
        </h3>
        {list?.length ? (
          <ul className="kx-work-list">
            {list.slice(0, 50).map((s) => (
              <SourceListItem
                key={s.id}
                source={s}
                invoke={invoke}
                workspaceId={workspaceId}
                actions={
                  removable ? (
                    <button className="kx-page-action" onClick={() => void link(s.id, false).catch((e) => toast(String(e)))}>
                      <Icon name="remove" size={12} /> Unlink
                    </button>
                  ) : undefined
                }
              />
            ))}
          </ul>
        ) : (
          empty
        )}
      </div>
    );
  return (
    <section
      className="kx-related"
      data-dropping={dropping || undefined}
      aria-label="Related sources"
      onDragOver={(e) => {
        if (hasItemDrag(e.dataTransfer)) {
          e.preventDefault();
          setDropping(true);
        }
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDropping(false)}
      onDrop={(e) => {
        setDropping(false);
        const ids = readItemDrag(e.dataTransfer).filter((i) => i.kind === "source" && i.id !== source.id).map((i) => i.id);
        if (!ids.length) return;
        e.preventDefault();
        void Promise.all(ids.map((id) => link(id))).catch((err) => toast(String(err)));
      }}
    >
      <header className="kx-related-head">
        <h2>Related</h2>
        <button className="kx-page-action" aria-expanded={!!picking} onClick={(e) => setPicking(e.currentTarget)}>
          <Icon name="plus" size={12} /> Add related…
        </button>
      </header>
      {picking && (
        <SourcePicker
          invoke={invoke}
          workspaceId={workspaceId}
          anchor={picking}
          exclude={[source.id, ...(related?.manual.map((s) => s.id) ?? [])]}
          onPick={(id) => {
            setPicking(undefined);
            void link(id).catch((e) => toast(String(e)));
          }}
          onClose={() => setPicking(undefined)}
        />
      )}
      {group("Linked by you", related?.manual, true, <p className="kx-related-hint">Drop a source here, or use Add related…, to link it both ways.</p>)}
      {group("Cites, in your library", related?.cites)}
      {group("Cited by, in your library", related?.citedBy)}
      {group("Other versions", related?.versions)}
    </section>
  );
}

/** Finds a source by its title, authors or identifiers, as you type. */
function SourcePicker({ invoke, workspaceId, anchor, exclude, onPick, onClose }: { invoke: Invoke; workspaceId: string; anchor: HTMLElement; exclude: string[]; onPick: (id: string) => void; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [text, setText] = useState("");
  const [found, setFound] = useState<Source[]>([]);
  const [at, setAt] = useState(0);
  // Hangs from the "Add related…" button the rect was measured from: flips above it near the
  // bottom of the page and follows it as the page scrolls.
  useAnchoredOverlay(true, box, anchor);
  useDismiss(true, { refs: [box], onDismiss: onClose, anchor: () => anchor });
  useEffect(() => {
    let live = true;
    const timer = setTimeout(
      () =>
        void libraryAction("library.source.list", { text: text.trim() || null, limit: 12, sort: text.trim() ? "title" : "updated", descending: !text.trim(), workspaceId })
          .then((page) => {
            if (!live) return;
            setFound(page.items.filter((s) => !exclude.includes(s.id)).slice(0, 8));
            setAt(0);
          })
          .catch(() => {}),
      120,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoke, workspaceId, text]);
  return createPortal(
    <div ref={box} className="kx-menu-popover kx-related-picker" role="dialog" aria-label="Add a related source">
      <input
        autoFocus
        className="kx-related-picker-field"
        placeholder="Find a source"
        aria-label="Find a source"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") setAt((i) => Math.min(found.length - 1, i + 1));
          else if (e.key === "ArrowUp") setAt((i) => Math.max(0, i - 1));
          else if (e.key === "Enter" && found[at]) onPick(found[at].id);
          else if (e.key === "Escape") onClose();
          else return;
          e.preventDefault();
        }}
      />
      {found.map((s, i) => (
        <button key={s.id} role="option" aria-selected={i === at} onMouseEnter={() => setAt(i)} onClick={() => onPick(s.id)}>
          <span className="kx-related-picker-title">{s.title || "Untitled"}</span>
          <small>{[shortCreators(s.creators), s.year].filter(Boolean).join(" · ")}</small>
        </button>
      ))}
      {!found.length && <p className="kx-related-picker-empty">No sources found</p>}
    </div>,
    document.body,
  );
}
