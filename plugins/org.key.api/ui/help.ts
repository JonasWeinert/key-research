// org.key.api's explanations, contributed to the shell's help registry (help-content.ts) when the
// package loads; its Help topic (manifest `contributes.help`) shows them. Typed for the shell
// through `ContributedHelp` (declaration merging). The shell loads it with the package
// (renderer/plugin-index.ts).
import { contributeHelp, helpEntries, type HelpEntry } from "../../../apps/key-office/apps/key/src/renderer/help-content";

const { explain } = helpEntries;

export const API_HELP = {
  "local-api.what": explain(
    "What is the local API?",
    [
      "The local API lets apps and agents on this Mac work with your library: search, add, cite and open, and run Key's actions. It listens on this Mac only.",
      "Each client has its own token and a grant: the workspaces it may reach, whether it may change anything, and the system services it may use. Destructive actions and file dialogs still ask you in Key.",
      "MCP clients, such as AI assistants, connect the same way and see Key's actions as tools. Revoking a client ends its access at once.",
    ],
    {
      steps: ["Open Settings › Local API & command line and turn the server on", "Choose New client, then pick its workspaces and permissions", "Copy the token into the client's secret storage: Key shows it once"],
      privacy: "Nothing leaves this Mac through the local API. Key lists each call with its outcome, never what it sent.",
    },
  ),
} satisfies Record<string, HelpEntry>;

type Entries = typeof API_HELP;
declare module "../../../apps/key-office/apps/key/src/renderer/help-content" {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface ContributedHelp extends Entries {}
}

contributeHelp("org.key.api", API_HELP);
