// org.key.citations' explanations, contributed to the shell's help registry (help-content.ts) when
// the package loads; its Help topic (manifest `contributes.help`) shows them. Typed for the shell
// through `ContributedHelp` (declaration merging).
import { contributeHelp, helpEntries, type HelpEntry } from "../../../apps/key-office/apps/key/src/renderer/help-content";

const { explain } = helpEntries;

export const CITATIONS_HELP = {
  "citations.what": explain(
    "Citations",
    [
      "Key formats citations and reference lists in any citation style (CSL): choose a default in Key Settings › Citations, and give a workspace its own in Workspace Settings › Citations & export.",
      "Copy reference (⌘⇧C) and Copy in-text citation (⌘⇧A) work on sources and highlights anywhere in Key. In notes and documents, Insert citation finds works in your library or online.",
      "Each source has a citation key for LaTeX and Pandoc, made from a pattern you can change. Bibliographies import and export as BibTeX, BibLaTeX, RIS, CSL-JSON, EndNote and CSV.",
      "Turned off in Settings › Plugins, citations already in your notes and documents keep their text and links, and keys stay with your sources; inserting and copying citations waits until it is on again.",
    ],
  ),
} satisfies Record<string, HelpEntry>;

type Entries = typeof CITATIONS_HELP;
declare module "../../../apps/key-office/apps/key/src/renderer/help-content" {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface ContributedHelp extends Entries {}
}

contributeHelp("org.key.citations", CITATIONS_HELP);
