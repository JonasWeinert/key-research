// The citation finder: the search picker (search-picker/SearchPicker.tsx) in cite mode, in a
// window over the app. Search the library (titles, authors, years, DOIs, journals, tags and the
// library's filter tokens; "smith 2020 p. 12" cites page 12) or online, gather several works in
// the citation, set each one's locator, prefix, suffix and whether its author is left out, put
// them in order, and see the citation as the document will show it. A work the library doesn't
// have yet is found online, added, and cited in one go.
//
// It is generic: give it the library (invoke, workspace) and `onCommit`; the DOCX and PPTX
// editors' citation provider (office/DocumentPane.tsx) and notes (lazy.tsx) both show it.
import { GlobalDialog } from "../../../../apps/key-office/apps/key/src/renderer/GlobalDrawer";
import type { Invoke } from "../../../../apps/key-office/apps/key/src/renderer/library-api";
import { Suspense } from "react";
import { useSeam } from "../../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { CiteOptions } from "../../../../apps/key-office/apps/key/src/renderer/search-picker/use-cite";
import type { SearchPickerSeam } from "../../../../apps/key-office/apps/key/src/renderer/plugins/search";

export interface CiteFinderProps extends CiteOptions {
  invoke: Invoke;
  workspaceId: string;
  onCancel(): void;
}

/** The finder in its window over the app (focus stays inside, Esc cancels). */
export function CiteFinder(props: CiteFinderProps) {
  return (
    <GlobalDialog label={props.mode === "edit" ? "Edit citation" : "Insert citation"} onClose={props.onCancel}>
      <CiteFinderPanel {...props} />
    </GlobalDialog>
  );
}

/** The finder without its window: the search picker (org.key.search's `org.key.search.picker`). */
export function CiteFinderPanel({ invoke, workspaceId, onCancel, ...cite }: CiteFinderProps) {
  const SearchPicker = useSeam<SearchPickerSeam>("org.key.search.picker")?.SearchPicker;
  if (!SearchPicker) return null;
  return (
    <Suspense fallback={null}>
      <SearchPicker mode="cite" invoke={invoke} workspaceId={workspaceId} cite={cite} onClose={onCancel} />
    </Suspense>
  );
}
