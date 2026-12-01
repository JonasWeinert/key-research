// What org.key.metadata offers other plugins' UI, through renderer seams (contributions/seams.ts).
// Consumers import these types only (`import type`), never the package's modules.
import type { MetadataAction } from "./actions";

export type { MetadataAction, MetadataActionContract, WorkAbout } from "./actions";

/** `org.key.metadata.lookups`: lookups, "Update metadata…", retraction checks and notices.
 *  Present only while the plugin is on: consumers show their lookup buttons, ask for fresh
 *  metrics and fetch what OpenAlex knows only then. What lookups stored (fields, notices, site
 *  icons, a source's graph) is the library's and keeps showing while it is off. */
export interface MetadataLookups {
  /** Runs one of the plugin's typed actions in a workspace. */
  action: MetadataAction;
}
