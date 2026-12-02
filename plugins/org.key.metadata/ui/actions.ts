// org.key.metadata's typed actions (manifest.json `contributes.actions`), as the renderer calls
// them: the kernel decides each one (refused while the plugin is off) and routes it to the
// workspace host, where the plugin's crate answers. No raw host call for metadata is made.
import { bridge, type Invoke, type OpenAlexExtra, type PersonPageData, type Source, type VenuePageData } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { JournalEntry, Operation, Published, RefreshProposal, RetractionSummary } from "../../../apps/key-office/apps/key/src/renderer/library-hygiene";

type Id = { id: string };
type Ids = { ids: string[] };
type Empty = Record<string, never>;

/** A cited or related work OpenAlex describes when it is opened (nothing is stored). */
export interface WorkAbout {
  abstract?: string | null;
  doi?: string | null;
  title?: string | null;
  oaUrl?: string | null;
  citedByCount?: number | null;
}

export interface MetadataActionContract {
  "metadata.enrich": [Ids, number];
  "metadata.metrics.get": [Id & { force?: boolean | null }, (Source & { refreshing?: boolean }) | null];
  "metadata.person.refresh": [Id & { force?: boolean | null }, (PersonPageData & { refreshing: boolean }) | null];
  "metadata.venue.refresh": [Id & { force?: boolean | null }, (VenuePageData & { refreshing: boolean }) | null];
  "metadata.citationsByYear.get": [{ kind: "person" | "venue" | "source"; id: string }, OpenAlexExtra];
  "metadata.cited.fill": [Id, { filled: number; remaining: number }];
  "metadata.work.get": [{ openalexId: string }, WorkAbout];
  "metadata.preview": [Ids, RefreshProposal[]];
  "metadata.apply": [{ items: { id: string; fields: Record<string, unknown> }[] }, Operation];
  "metadata.published.add": [Id & { published: Published }, { id: string; entry: JournalEntry | null }];
  "metadata.retraction.list": [Empty, RetractionSummary];
  "metadata.retraction.markSeen": [Empty, boolean];
  "metadata.retraction.dismiss": [Ids & { dismissed?: boolean | null }, number];
  "metadata.retraction.check": [{ ids?: string[] | null }, { checked: number; flagged: number }];
}

type Params<K extends keyof MetadataActionContract> = { workspaceId: string } & (MetadataActionContract[K][0] extends Empty ? object : MetadataActionContract[K][0]);
export type MetadataAction = <K extends keyof MetadataActionContract>(name: K, params: Params<K>) => Promise<MetadataActionContract[K][1]>;

export const metadataAction: MetadataAction = (name, params) => bridge().action(name, params as Record<string, unknown>);

export type { Invoke };
