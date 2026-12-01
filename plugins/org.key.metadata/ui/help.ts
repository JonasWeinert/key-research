// org.key.metadata's explanations, contributed to the shell's help registry (help-content.ts) when
// the package loads; its Help topic (manifest `contributes.help`) shows them. Typed for the shell
// through `ContributedHelp` (declaration merging). The notices and the field review sheet keep the
// shell's own entries (`retraction.what`, `metadata.update`): they show while the plugin is off.
import { contributeHelp, helpEntries, type HelpEntry } from "../../../apps/key-office/apps/key/src/renderer/help-content";

const { explain } = helpEntries;

export const METADATA_HELP = {
  "metadata.what": explain("Looking up details", [
    "When you add a work with a DOI, PubMed id or OpenAlex id, Key looks it up in OpenAlex and fills in its authors, journal, year, abstract, topics, funding and citations. A PDF without one is identified by its title, through OpenAlex, Crossref and Semantic Scholar.",
    "Update metadata compares a source with what the catalogues say now and lets you choose each change. Key also checks DOIs for retractions and corrections about once a week, and shows the icon of the site, journal or publisher a source came from.",
    "Turned off in Settings › Plugins, Key asks none of them, and everything already found stays on your sources.",
  ]),
} satisfies Record<string, HelpEntry>;

type Entries = typeof METADATA_HELP;
declare module "../../../apps/key-office/apps/key/src/renderer/help-content" {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface ContributedHelp extends Entries {}
}

contributeHelp("org.key.metadata", METADATA_HELP);
