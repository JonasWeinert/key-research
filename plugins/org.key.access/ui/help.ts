// org.key.access's explanations, contributed to the shell's help registry (help-content.ts) when the
// package loads; its Help topic (manifest `contributes.help`) shows them. Typed for the shell
// through `ContributedHelp` (declaration merging). The shell loads it with the package
// (renderer/plugin-index.ts).
import { contributeHelp, helpEntries, type HelpEntry } from "../../../apps/key-office/apps/key/src/renderer/help-content";

const { explain } = helpEntries;

export const ACCESS_HELP = {
  "access.what": explain(
    "Library access",
    [
      "When Find PDF finds no free copy, Key can fetch the article through your library: its proxy, or the publisher’s sign-in for your institution.",
      "With the Key extension in your own browser, Key fetches the PDF there, where you are already signed in. If a page asks for you, Key says so and shows you the tab.",
      "Key waits a while between two articles from the same publisher, so your library’s access is not suspended for fetching too fast.",
    ],
    {
      steps: ["Choose your institution in Key Settings › Library access", "Connect your browser with the Key extension", "Choose Find PDF on a source"],
      privacy: "Key sends your institution’s name only to find its sign-in. Articles are fetched by your own browser, with your own sign-in.",
    },
  ),
} satisfies Record<string, HelpEntry>;

type Entries = typeof ACCESS_HELP;
declare module "../../../apps/key-office/apps/key/src/renderer/help-content" {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface ContributedHelp extends Entries {}
}

contributeHelp("org.key.access", ACCESS_HELP);
