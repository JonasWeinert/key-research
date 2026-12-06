// org.key.cli's explanations, contributed to the shell's help registry (help-content.ts) when the
// package loads; its Help topic (manifest `contributes.help`) shows them. Typed for the shell
// through `ContributedHelp` (declaration merging). The shell loads it with the package
// (renderer/plugin-index.ts).
import { contributeHelp, helpEntries, type HelpEntry } from "../../../apps/key-office/apps/key/src/renderer/help-content";

const { explain } = helpEntries;

export const CLI_HELP = {
  "cli.what": explain(
    "The key command",
    [
      "The key command searches, adds, cites and opens your library from Terminal, and runs any action in Key. Agents can use it too.",
      "Install it from Settings › Local API & command line: it goes in a folder on your shell's PATH. Before it reaches your library it pairs with Key, with a code you compare in Key and in Terminal.",
    ],
    { steps: ["Install it in Settings › Local API & command line", "Run key login in Terminal and compare the code Key shows", "Run key --help to see every command"] },
  ),
} satisfies Record<string, HelpEntry>;

type Entries = typeof CLI_HELP;
declare module "../../../apps/key-office/apps/key/src/renderer/help-content" {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface ContributedHelp extends Entries {}
}

contributeHelp("org.key.cli", CLI_HELP);
