// org.key.library's explanations, contributed to the shell's help registry (help-content.ts)
// when the package loads; its Help topic (manifest `contributes.help`) shows them.
import { contributeHelp, helpEntries, type HelpEntry } from "../../../apps/key-office/apps/key/src/renderer/help-content";

const { explain } = helpEntries;

export const LIBRARY_HELP = {
  "library.what": explain(
    "Library",
    [
      "The library holds a workspace's sources: papers, books, web pages, videos and files, with their details, notes and highlights. Collections and tags organise them; the Inbox keeps what you saved for later and what arrives from what you follow.",
      "A source's page and the inspector show its details, what it links to and what links to it. People, venues, topics and tags open as pages of their own, and the relation map draws how sources cite each other.",
      "With the library switched off in Settings › Plugins its tabs say so and offer to turn it back on, and its menus, inspector sections and settings leave. Your sources, collections and tags stay in the workspace, untouched, and come back as they were when it is on again.",
    ],
  ),
} satisfies Record<string, HelpEntry>;

type Entries = typeof LIBRARY_HELP;
declare module "../../../apps/key-office/apps/key/src/renderer/help-content" {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface ContributedHelp extends Entries {}
}

contributeHelp("org.key.library", LIBRARY_HELP);
