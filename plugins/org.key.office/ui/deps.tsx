// What org.key.office's renderer uses of other areas, reached through their seams (never their
// files): the notes' library search and source opening (citing in a document is citing in a
// note), and the library's cited-work aside, Inbox state, collection chooser and source move.
// Each part degrades while its provider is turned off. Types only are imported.
import type { ComponentProps } from "react";
import { seam, useSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { openItemAt } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { LibraryWorks } from "../../../apps/key-office/apps/key/src/renderer/source-list";
import type { SourceMover } from "../../../apps/key-office/apps/key/src/renderer/source-move";
import type { NotesEditing } from "../../org.key.notes/ui/api";

const WORKS = "org.key.library.works";
const SOURCE_MOVE = "org.key.library.sourceMove";
const NOTES = "org.key.notes.editing";

const off = (area: string): never => {
  throw Error(`${area} is turned off in Settings › Plugins`);
};
const need = <T extends object>(id: string, area: string) => seam<T>(id) ?? off(area);

// Notes: the `@` search of the library, and opening a cited source (at its page). While notes is
// off the search finds nothing and a source opens in its tab.
type Sources = Pick<ReturnType<NotesEditing["noteSources"]>, "searchItems" | "onOpenSource">;
export function librarySources(invoke: Invoke, workspaceId: string): Sources {
  let sources: Sources | undefined;
  const current = () => (sources ??= seam<NotesEditing>(NOTES)?.noteSources(invoke, workspaceId));
  return {
    searchItems: async (query) => (await current()?.searchItems(query)) ?? [],
    onOpenSource: (id, page, annotationId, quote) => {
      const notes = current();
      if (notes) return notes.onOpenSource(id, page, annotationId, quote);
      openItemAt({ kind: "source", id }, "tab", undefined, workspaceId, invoke);
    },
  };
}

// The library: what it has of a cited work (Add to library, In library), the Inbox's state.
export function WorkAside(props: ComponentProps<LibraryWorks["WorkAside"]>) {
  const library = useSeam<LibraryWorks>(WORKS);
  if (library) return <library.WorkAside {...props} />;
  return <div className="key-ref-aside">{props.children}</div>;
}
export const webResultOf: LibraryWorks["webResultOf"] = (...args) => need<LibraryWorks>(WORKS, "The library").webResultOf(...args);
export const chooseCollections: LibraryWorks["chooseCollections"] = (...args) => need<LibraryWorks>(WORKS, "The library").chooseCollections(...args);

// The source move: a document's cited work into the library.
export const moveSource: SourceMover["moveSource"] = (...args) => need<SourceMover>(SOURCE_MOVE, "The library").moveSource(...args);
export const candidateFromCsl: SourceMover["candidateFromCsl"] = (...args) => need<SourceMover>(SOURCE_MOVE, "The library").candidateFromCsl(...args);
