// org.key.search's explanations, contributed to the shell's help registry (help-content.ts) when
// the package loads; its Help topic (manifest `contributes.help`) shows them. Typed for the shell
// through `ContributedHelp` (declaration merging). The query syntax and the filters stay the
// shell's (`search.syntax`, `search.filters`): the library's filter field explains them too.
import { contributeHelp, helpEntries, type HelpEntry } from "../../../apps/key-office/apps/key/src/renderer/help-content";

const { explain } = helpEntries;

export const SEARCH_HELP = {
  "search.what": explain(
    "Search",
    [
      "Search everything (⌘⇧F) finds notes, sources, highlights, canvases and pages by their titles and details, their full text and, with the on-device search model, what they mean. Open quickly (⌘P) jumps to one by its title.",
      "Key makes your library searchable in the background: it reads each PDF, document and saved page, finds its structure and references, and indexes its passages. Settings › This workspace › Indexing shows the progress and can pause it.",
      "Turned off in Settings › Plugins, the search window, the search tab and indexing stop; the commands (⌘K) still work. What is already indexed stays on disk and is used again as soon as Search is turned on.",
    ],
  ),
} satisfies Record<string, HelpEntry>;

type Entries = typeof SEARCH_HELP;
declare module "../../../apps/key-office/apps/key/src/renderer/help-content" {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface ContributedHelp extends Entries {}
}

contributeHelp("org.key.search", SEARCH_HELP);
