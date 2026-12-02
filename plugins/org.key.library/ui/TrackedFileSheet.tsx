// The sheet that asks about documents dropped from a place Key already tracks (a linked folder,
// a library source's file, Zotero's storage): copy them into the workspace, or keep them where
// they are (the original opens, still tracked). Return is Copy into Workspace; Escape does
// nothing. workspace-files.ts asks through it.
import { useEffect, useState } from "react";
import { GlobalDrawer } from "../../../apps/key-office/apps/key/src/renderer/GlobalDrawer";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { isPresentationFile } from "../../../apps/key-office/apps/key/src/renderer/open-file";
import { onTrackedRequest, type TrackedPlace, type TrackedRequest } from "./workspace-files";
import "./tracked-file-sheet.css";

/** Where a file is, in a sentence's words. */
export function placeText(place: TrackedPlace): string {
  if (place.kind === "linked") return `in the linked folder “${place.label}”`;
  if (place.kind === "library") return `the file of “${place.label}” in your library`;
  return "in Zotero’s storage";
}

export default function TrackedFileSheetHost() {
  const [request, setRequest] = useState<TrackedRequest>();
  useEffect(() => onTrackedRequest(setRequest), []);
  if (!request) return null;
  return <TrackedFileSheet key={request.files.map((f) => f.path).join("\n")} request={request} onDone={() => setRequest(undefined)} />;
}

function TrackedFileSheet({ request, onDone }: { request: TrackedRequest; onDone: () => void }) {
  const [remember, setRemember] = useState(false);
  const { files, target } = request;
  const one = files.length === 1 ? files[0] : undefined;
  const answer = (choice?: "copy" | "keep") => {
    request.resolve(choice ? { choice, remember } : undefined);
    onDone();
  };
  return (
    <GlobalDrawer presentation="sheet" label="Copy into workspace" onClose={() => answer()}>
      <form
        className="key-property-editor kx-tracked-sheet"
        data-modal-view="tracked"
        onSubmit={(e) => {
          e.preventDefault();
          answer("copy");
        }}
      >
        <header>
          <span className="kx-tracked-icon" aria-hidden>
            <Icon name={one && isPresentationFile(one.name) ? "fileSlides" : "fileDoc"} size={22} />
          </span>
          <h2>{one ? `Copy “${one.name}” into the workspace?` : `Copy ${files.length} documents into the workspace?`}</h2>
          <p>
            {one
              ? `It is already ${placeText(one.place)}. A copy in ${target} is the workspace’s own; keeping it where it is opens the original, which Key keeps tracking.`
              : `They are already in places Key tracks. Copies in ${target} are the workspace’s own; keeping them where they are leaves the originals tracked.`}
          </p>
        </header>
        {!one && (
          <ul className="kx-tracked-list" aria-label="Documents">
            {files.map((file) => (
              <li key={file.path} title={file.path}>
                <Icon name={isPresentationFile(file.name) ? "fileSlides" : "fileDoc"} size={14} />
                <span>{file.name}</span>
                <small>{placeText(file.place)}</small>
              </li>
            ))}
          </ul>
        )}
        <footer className="kx-merge-actions">
          <label className="kx-tracked-remember">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
            Don’t ask again
          </label>
          <span className="kx-spacer" />
          <button type="button" className="kx-page-action" onClick={() => answer("keep")}>
            Keep It Where It Is
          </button>
          <button type="submit" className="kx-page-action kx-page-action-primary" autoFocus>
            Copy into Workspace
          </button>
        </footer>
      </form>
    </GlobalDrawer>
  );
}
