// org.key.notes's explanations, contributed to the shell's help registry (help-content.ts) when the
// package loads; its Help topic (manifest `contributes.help`) shows them. Typed for the shell
// through `ContributedHelp` (declaration merging). The shell loads it with the package
// (renderer/plugin-index.ts).
import { contributeHelp, helpEntries, type HelpEntry } from "../../../apps/key-office/apps/key/src/renderer/help-content";

const { explain, tip } = helpEntries;

export const NOTES_HELP = {
  "notes.what": explain(
    "Notes",
    [
      "A note is a page you write in Markdown: on its own, or on a source, where it sits beside the source’s details and highlights. Key saves it as you type.",
      "Type / for blocks (headings, lists, callouts, quotes, embeds), @ to cite a source or link anything in the workspace, and [[ to mention a note or page. ⇧⌘L opens the library beside the note to insert citations and quotes.",
      "Notes are found by search and show what links to them. With Notes switched off in Settings › Plugins they stay in the workspace, untouched, and come back when it is on again.",
    ],
  ),
  "tip.note-cite": tip("Cite in notes", "Type @ in a note and start typing a title or author to cite a source from your library."),
} satisfies Record<string, HelpEntry>;

type Entries = typeof NOTES_HELP;
declare module "../../../apps/key-office/apps/key/src/renderer/help-content" {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface ContributedHelp extends Entries {}
}

contributeHelp("org.key.notes", NOTES_HELP);
