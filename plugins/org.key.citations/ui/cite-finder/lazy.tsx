// Notes' way to the citation finder: loaded the first time a note asks for it.
import { lazy, Suspense } from "react";
import type { Invoke } from "../../../../apps/key-office/apps/key/src/renderer/library-api";
import type { CitationFinderRequest } from "../../../org.key.notes/ui/note-editor/types";

const Finder = lazy(() => import("./CiteFinder").then((m) => ({ default: m.CiteFinder })));

/** A note editor's `citationFinder`: Key's CiteFinder over this workspace's library. */
export const noteCitationFinder = (invoke: Invoke, workspaceId: string) =>
  function citationFinder(request: CitationFinderRequest) {
    return (
      <Suspense fallback={null}>
        <Finder invoke={invoke} workspaceId={workspaceId} {...request} />
      </Suspense>
    );
  };
