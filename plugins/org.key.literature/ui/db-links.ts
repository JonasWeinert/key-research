// Links out of database search: a database's page or a work's link opens in the browser (the
// shell's openUrl), and a report saved as a note tells open note lists (the shell's
// `key:notes-changed` event, as note-events.ts sends it).
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";

export function openWebLink(url: string) {
  void shellUi.openUrl({ url });
}

export const notesChanged = () => window.dispatchEvent(new Event("key:notes-changed"));
