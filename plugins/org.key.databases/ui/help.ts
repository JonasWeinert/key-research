// org.key.databases's explanations, contributed to the shell's help registry (help-content.ts)
// when the package loads; its Help topic (manifest `contributes.help`) shows them.
import { contributeHelp, helpEntries, type HelpEntry } from "../../../apps/key-office/apps/key/src/renderer/help-content";

const { explain } = helpEntries;

export const DATABASES_HELP = {
  "databases.what": explain(
    "Databases",
    [
      "A database is a table of anything in the workspace: sources, notes, people, files or rows of your own. Each view shows it as a table, list, gallery, board, calendar or timeline, with its own filters, sorts and groups.",
      "Columns can be text, numbers, dates, choices, checkboxes, people, relations to other rows or items, lookups and rollups across those relations, and formulas. Rows can have sub-items and a page of their own. Auto-add rules keep adding the library items that match them.",
      "With Databases switched off in Settings › Plugins its tabs say so and offer to turn it back on, and the systematic review, which keeps its records in databases, goes off with it. The tables stay in the workspace, untouched, and come back as they were when it is on again.",
    ],
  ),
} satisfies Record<string, HelpEntry>;

type Entries = typeof DATABASES_HELP;
declare module "../../../apps/key-office/apps/key/src/renderer/help-content" {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface ContributedHelp extends Entries {}
}

contributeHelp("org.key.databases", DATABASES_HELP);
