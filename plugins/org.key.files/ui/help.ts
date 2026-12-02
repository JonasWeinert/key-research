// org.key.files' explanations, contributed to the shell's help registry (help-content.ts) when the
// package loads; its Help topics (manifest `contributes.help`) show them. Typed for the shell
// through `ContributedHelp` (declaration merging). The shell loads it with the package
// (renderer/plugin-index.ts).
import { contributeHelp, helpEntries, type HelpEntry } from "../../../apps/key-office/apps/key/src/renderer/help-content";

const { explain } = helpEntries;

export const FILES_HELP = {
  "files.linked": explain(
    "Linked folders",
    [
      "A linked folder is a folder elsewhere on your Mac that you list in the sidebar beside your workspace’s own notes and pages. Its files stay where they are: Key reads them in place and never moves or copies them.",
      "Link one with + › Link a folder… in the sidebar. Its menu turns tracking on or off (Key watches the folder and lists changes as they happen) and indexing (its files are searchable and can be linked from notes with [[).",
      "Text and code files open in Key’s editor and save back to the file; PDFs open in the reader; Word documents and presentations open in their editors; other files show a preview and open in their default app.",
      "A file changed in another app while you edit it is not overwritten: Key shows what changed and lets you reload it.",
    ],
  ),
  "files.terminal": explain(
    "The terminal",
    [
      "A terminal opens a shell in a linked folder, or in the folder of the file you are looking at: choose Terminal on a file’s page or Open terminal here in a folder’s menu.",
      "Python, R, Julia, JavaScript and TypeScript, shell and Quarto files can run from their page: Key finds the folder’s virtual environments and interpreters, remembers the one you choose, and shows the run in a terminal below the file.",
      "Closing a terminal ends what runs in it. Terminals end too when you turn off Files and terminal in Settings › Plugins.",
    ],
  ),
} satisfies Record<string, HelpEntry>;

type Entries = typeof FILES_HELP;
declare module "../../../apps/key-office/apps/key/src/renderer/help-content" {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface ContributedHelp extends Entries {}
}

contributeHelp("org.key.files", FILES_HELP);
