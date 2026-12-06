// org.key.reading's explanations, contributed to the shell's help registry (help-content.ts) when the
// package loads; its Help topic (manifest `contributes.help`) shows them. Typed for the shell
// through `ContributedHelp` (declaration merging). The shell loads it with the package
// (renderer/plugin-index.ts).
import { contributeHelp, helpEntries, type HelpEntry } from "../../../apps/key-office/apps/key/src/renderer/help-content";

const { hint, explain } = helpEntries;

export const READING_HELP = {
  "reading.what": explain(
    "The reading list",
    [
      "Every source has a reading status: unread, in progress or read. Opening a source’s PDF moves it to in progress, and reaching its last page marks it read.",
      "A status you set yourself stays until you change it. To read lists what you have not finished; Recently read, what you finished last.",
      "From your browser, the Key extension can save a page straight to your reading list.",
      "Reading lists keep sources in an order you choose. Right-click sources and choose Add to reading list…, then drag them into order or sort a list once by date added, year, citations or author.",
    ],
  ),
  "reading.status": hint("Unread, in progress or read: Key moves it along as you read, unless you set it yourself."),
} satisfies Record<string, HelpEntry>;

type Entries = typeof READING_HELP;
declare module "../../../apps/key-office/apps/key/src/renderer/help-content" {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface ContributedHelp extends Entries {}
}

contributeHelp("org.key.reading", READING_HELP);
