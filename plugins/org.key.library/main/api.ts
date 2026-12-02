// What the library's main half and the app lend each other (types only: imported with
// `import type`). The app keeps windows, tabs and the workspace hosts; the library keeps
// downloading a PDF into it, documents brought into a workspace, the sidebar's Duplicate and
// Rename, and "Add to library" from inside a native view.
import type { AddFromSourceDeps } from "./add-from-source";
import type { downloadPdf } from "./download-pdf";
import type { addFilesToWorkspace, duplicateFiles, renameFile } from "./workspace-drop";

/** The seam the app provides for the library's main half. */
export const LIBRARY_APP_SEAM = "org.key.shell.library";
/** The seam the library's main half provides while it is on. */
export const LIBRARY_MAIN_SEAM = "org.key.library.main";

/** `org.key.shell.library`: the windows a native view's "Add to library" asks in. */
export type LibraryAppServices = AddFromSourceDeps;

/** `org.key.library.main`: the library's main half while it is on. */
export interface LibraryMain {
  downloadPdf: typeof downloadPdf;
  addFilesToWorkspace: typeof addFilesToWorkspace;
  duplicateFiles: typeof duplicateFiles;
  renameFile: typeof renameFile;
}
