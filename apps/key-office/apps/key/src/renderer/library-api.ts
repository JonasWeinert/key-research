// Types and helpers for the workspace library (`store_*` host commands).
import type { ModelsListing } from "./models-ui";
import itemTypeRegistry from "../../../../../../crates/key-store/item-types.json";
import type { CitableSource, Creator } from "../../../../../../plugins/org.key.citations/ui/citation";
import type { IconName } from "./icons";
import type { ActionCatalogue } from "../shared/actions";
import type { RendererActionBridge } from "../shared/actions-ui";

export type Invoke = <T = unknown>(command: string, args?: Record<string, unknown>, workspaceId?: string) => Promise<T>;

export interface Source extends CitableSource {
  creators: Creator[];
  tags: string[];
  properties: Record<string, unknown>;
  /** Formula properties' values, computed by the host: a value or `{ error }`. */
  formulaValues?: Record<string, unknown>;
  /** In a grouped list: the value of the field it is grouped by. */
  groupValue?: unknown;
  collections: string[];
  starred: boolean;
  indexStatus: string;
  /** For a Zotero item, its Zotero key. */
  originKey?: string | null;
  indexError?: string | null;
  indexedChunks: number;
  indexTotal: number;
  origin?: string | null;
  addedAt: number;
  updatedAt: number;
  trashedAt?: number | null;
  noteCount: number;
  annotationCount: number;
  /** The page header: icon and cover. */
  appearance?: Record<string, unknown>;
  shortTitle?: string;
  /** The title in the work's first language (a translation's original). */
  originalTitle?: string;
  containerShort?: string;
  series?: string;
  pmid?: string;
  pmcid?: string;
  arxivId?: string;
  accessed?: string;
  abstract?: string;
  language?: string;
  rights?: string;
  extra?: string;
  /** unread | reading | read (none is unread); the reading list's (plugins/org.key.reading). */
  readState?: string;
  lastOpenedAt?: number;
  lastReadAt?: number;
  /** Pages seen in a reader (with `pageCount`, the Progress column); none when none were. */
  pagesRead?: number;
  /** Site icons (source-icon.tsx): its own, its journal's and its publisher's. */
  siteIcon?: import("./source-icon").IconRef;
  containerIcon?: import("./source-icon").IconRef;
  publisherIcon?: import("./source-icon").IconRef;
  filePath?: string;
  fileHash?: string;
  fileSize?: number;
  mime?: string;
  pageCount?: number;
  durationSeconds?: number;
  // From OpenAlex (stored: filterable; cached: `metricsAt` says when they were fetched).
  openalexId?: string;
  workType?: string;
  oaStatus?: string;
  oaUrl?: string;
  retracted?: number;
  /** A Crossref notice: retraction | withdrawal | expression_of_concern | correction …, its DOI and date. */
  retractionKind?: string;
  retractionNotice?: string;
  retractionDate?: string;
  retractionCheckedAt?: number;
  retractionDismissed?: number;
  /** Fields the user set by hand: lookups leave them alone. */
  editedFields?: string[];
  citedByCount?: number;
  fwci?: number;
  metricsAt?: number;
  /** pending | requested | done | not_found | failed */
  enrichStatus?: string;
  enrichError?: string;
  enrichedAt?: number;
  /** How an added PDF was identified: metadata | page | arxiv (the DOI it carries) or title. */
  identifiedBy?: string;
  venueId?: string;
  publisherId?: string;
}

// ── The metadata graph around sources (people, venues, topics …) ─────────────

export interface Institution {
  id: string;
  name: string;
  ror?: string | null;
  openalexId?: string | null;
  country?: string | null;
  type?: string | null;
}
export interface Person {
  id: string;
  name: string;
  family?: string | null;
  given?: string | null;
  orcid?: string | null;
  openalexId?: string | null;
  institution?: Institution | null;
  worksCount?: number | null;
  citedByCount?: number | null;
  hIndex?: number | null;
  i10Index?: number | null;
  metricsAt?: number | null;
  names: string[];
  sourceCount: number;
}
export interface Venue {
  id: string;
  name: string;
  issnL?: string | null;
  issns: string[];
  type?: string | null;
  openalexId?: string | null;
  publisher?: { id: string; name: string; openalexId?: string | null } | null;
  homepage?: string | null;
  isOa?: boolean | null;
  inDoaj?: boolean | null;
  worksCount?: number | null;
  citedByCount?: number | null;
  hIndex?: number | null;
  metricsAt?: number | null;
  sourceCount: number;
}
export interface TopicRef {
  id: string;
  name: string;
  level: string;
}
export interface Topic extends TopicRef {
  path: TopicRef[];
  sourceCount: number;
}
export interface NamedCount {
  id: string;
  name: string;
  count: number;
}
export interface MergeSuggestion {
  person: Person;
  other: Person;
  reason: string;
}
export interface PersonPageData {
  person: Person;
  coauthors: NamedCount[];
  venues: NamedCount[];
  topics: NamedCount[];
  firstYear?: number | null;
  lastYear?: number | null;
  suggestions: MergeSuggestion[];
}
export interface VenuePageData {
  venue: Venue;
  people: NamedCount[];
  topics: NamedCount[];
  firstYear?: number | null;
  lastYear?: number | null;
}
export interface TopicPageData {
  topic: Topic;
  children: NamedCount[];
  people: NamedCount[];
  venues: NamedCount[];
}
export interface TagPageData {
  name: string;
  sourceCount: number;
  firstYear?: number | null;
  lastYear?: number | null;
}
/** What `store_relation_map` answers: the centre and the strongest of each kind around it. */
export type MapKind = "topic" | "field" | "person" | "venue" | "tag" | "collection" | "source";
export interface MapNode {
  kind: MapKind;
  id: string;
  name: string;
  count: number;
  detail?: string;
}
export interface RelationMapData {
  center: MapNode;
  nodes: MapNode[];
  links: { a: string; b: string; weight: number }[];
  more: Partial<Record<MapKind, number>>;
}
export interface WorkReference {
  origin: "pdf" | "openalex";
  seq: number;
  number?: number | null;
  title?: string | null;
  byline?: string | null;
  year?: number | null;
  container?: string | null;
  doi?: string | null;
  openalexId?: string | null;
  text?: string | null;
  matchedSourceId?: string | null;
}
export interface SourceGraph {
  people: { position: number; personId: string; name: string; role: string; corresponding: boolean; orcid?: string | null; openalexId?: string | null; institutions: Institution[] }[];
  venue?: Venue | null;
  publisher?: { id: string; name: string } | null;
  topics: (TopicRef & { score?: number | null; primary: boolean; path: TopicRef[] })[];
  keywords: { id: string; name: string; score?: number | null }[];
  grants: { funderId: string; funder: string; awardId?: string | null; title?: string | null }[];
  references: WorkReference[];
  citedBy: { id: string; title: string; year?: number | null }[];
}
/** Not stored: fetched from OpenAlex when shown. */
export interface OpenAlexExtra {
  countsByYear: { year: number; cited_by_count?: number; works_count?: number }[];
  related: { openalexId: string; title: string; byline: string; year?: number | null; doi?: string | null; container?: string | null; matchedSourceId?: string | null }[];
}
/** "2 days ago": when a cached count was fetched. */
export function fetchedAgo(at?: number | null) {
  if (!at) return "not fetched yet";
  const days = Math.floor((Date.now() - at) / 86_400_000);
  return days < 1 ? "today" : days === 1 ? "yesterday" : days < 60 ? `${days} days ago` : new Date(at).toLocaleDateString();
}
export const OA_LABEL: Record<string, string> = { gold: "Gold open access", green: "Green open access", hybrid: "Hybrid open access", bronze: "Bronze open access", diamond: "Diamond open access", closed: "Closed access" };

export interface Counts {
  all: number;
  trashed: number;
  starred: number;
  unfiled: number;
  ready: number;
  indexing: number;
  attention: number;
  /** Flagged as retracted and not dismissed. */
  retracted?: number;
  /** Queued to read (in progress, or marked unread by hand), and read at some point. */
  toRead?: number;
  recent?: number;
}
export interface SourcePage {
  items: Source[];
  total: number;
  nextOffset: number | null;
  counts: Counts;
  /** With `group`: every group of the view in order, with its size. */
  groups?: { value: unknown; count: number }[];
}
export interface Facet {
  value: string;
  count: number;
}
export interface Facets {
  tags: Facet[];
  itemTypes: Facet[];
  kinds: Facet[];
  years: Facet[];
}
export interface Collection {
  id: string;
  parentId: string | null;
  name: string;
  position: number;
  sourceCount: number;
  /** "zotero:KEY" for a collection mirrored from Zotero. */
  originKey?: string | null;
}
export interface Note {
  id: string;
  sourceId: string | null;
  title: string;
  body: string;
  createdAt: number;
  updatedAt: number;
  /** Standard fields under a source's keys (`creators`, `year` ...). */
  fields?: Record<string, unknown>;
  /** The user's own properties. */
  properties?: Record<string, unknown>;
  /** The page header: icon and cover. */
  appearance?: Record<string, unknown>;
}
export interface Passage {
  id: string;
  page: number | null;
  startSeconds: number | null;
  /** A document section, media time or normalized image region supplied by Rust. */
  anchor?: string | null;
  heading?: string | null;
  snippet: string;
  text: string;
  score: number;
  /** Found by meaning only: none of the query words occur in it. */
  related?: boolean;
  /** Set when the passage is from a note rather than the document. */
  noteId?: string | null;
}
export interface FieldMatch {
  field: "creators" | "container" | "abstract" | "tags" | "notes" | "identifiers" | "plugins";
  snippet: string;
}
export interface SearchHit {
  sourceId: string;
  documentHash: string;
  title: string;
  score: number;
  metadataMatch: boolean;
  source?: Source;
  fields: FieldMatch[];
  passages: Passage[];
}
/** A note that belongs to no source. */
export interface NoteHit {
  noteId: string;
  /** Its title, or else its first line. */
  title: string;
  score: number;
  passages: Passage[];
}
export interface FileHit {
  fileId: string;
  name: string;
  /** The folder's name and the path inside it. */
  path: string;
  score: number;
  nameMatch: boolean;
  passages: SearchHit["passages"];
}
export interface SearchResult {
  hits: SearchHit[];
  /** Standalone notes, only when nothing narrows the search. */
  notes: NoteHit[];
  /** Files of indexed linked folders, likewise. */
  files?: FileHit[];
  semantic: boolean;
  keywordPassages: number;
  semanticPassages: number;
}
export interface IndexJob {
  id: string;
  title: string;
  kind: string;
  /** opening | identifying | analysing | reading | chunking | embedding | queued */
  stage: string;
  done: number;
  total: number;
  priority?: "visible" | "selected" | "opened" | null;
  /** Within `analysing`: "layout" (page geometry) or "layout-model"; `step` of `steps` passes. */
  phase?: string;
  step?: number;
  steps?: number;
}
/** The source whose references are being found or looked up now (`store_status`). */
export interface ReferencesActivity {
  id: string;
  title?: string | null;
  /** detecting | resolving */
  stage: string;
  done: number;
  total: number;
}
export interface IndexActivity {
  paused: boolean;
  /** Bulk indexing held back by the power policy (on battery, Low Power Mode). */
  held?: boolean;
  reading?: IndexJob | null;
  embedding?: IndexJob | null;
  upNext: IndexJob[];
  batchDone: number;
  batchTotal: number;
  secondsPerSource?: number | null;
  vectorsPending: number;
}
export interface LibraryStatus {
  /** The power policy (key-desktop-host power.rs). */
  power?: { held: "battery" | "low-power" | null; mode: string; continued: boolean };
  model: { state: string; received: number; total: number; error?: string | null };
  busy: boolean;
  vectors: number;
  counts: Counts;
  activity?: IndexActivity;
  references?: ReferencesActivity | null;
  /** Sources waiting for an OpenAlex lookup. */
  enrichment?: number;
  /** Older PDFs identified and looked up in the background, behind everything else. */
  backfill?: { identify: number; lookup: number };
  /** On-device models (models-ui.tsx): state, progress and disk use. */
  models?: ModelsListing;
}

export type Theme = "system" | "light" | "dark";
export interface AppSettings {
  keyboard?: import("../shared/keyboard-settings").KeyboardSettings;
  theme: Theme;
  onboarded: boolean;
  layoutModel: boolean;
  /** Download on-device models by themselves when first needed (default on). */
  modelsAutoDownload?: boolean;
  /** Only from Key's own repositories, never a file's original source (default off). */
  modelsOwnSourcesOnly?: boolean;
  zoteroSync: boolean;
  /** Look sources up in OpenAlex when they are imported with a DOI (and refresh counts when viewed). */
  openalex: boolean;
  /** Sent with OpenAlex requests (their polite pool); empty uses the app's own address. */
  openalexMailto: string;
  openalexApiKey: string;
  /** Web search providers by id: turned off, or given an API key. */
  webProviders: Record<string, { enabled?: boolean; apiKey?: string; baseUrl?: string }>;
  /** Web search engines: their order, what happens when one fails, scholarly narrowing. */
  webEngines?: { order: string[]; fallback: "next" | "stop"; scholarly: boolean };
  /** A work added from another source's context: ask, use the origin's collections, or the library only. */
  addFromSource: "ask" | "origin" | "library";
  /** Find PDF for references as they are added (off by default). */
  findPdfOnAdd?: boolean;
  /** The CSL style id and locale citations use (the host reads them from the settings file). */
  citationStyle?: string;
  citationLocale?: string;
  /** HTTPS origin for public citation links; empty follows the shared default. */
  citationHost?: string;
  /** What Key shows when it opens (app-level): the workspaces window, last time's windows, or the last workspace. */
  openAtLaunch?: "workspaces" | "restore" | "last";
  /** Where a new tab opens: right after the active tab (default) or at the end. */
  newTabPosition?: "next" | "end";
  /** Where links followed from each link context open (renderer/link-contexts.ts). */
  linkPlacement?: Record<string, "here" | "tab" | "split">;
  /** Key's icon in the menu bar (notification area elsewhere), keeping Key running when its windows close. */
  menuBarExtra?: boolean;
  /** Which sources open in reading mode (the view last used for each kind; off by default). */
  readingMode?: { pdf: boolean; web: boolean };
  /** The PDF reader's preferences: citation cards, link marks, the zoom a PDF opens at. */
  reader?: import("../shared/reader-settings").ReaderSettings;
  /** The browser a linked project's sign-in is copied from. */
  signInBrowser?: "default" | "chrome" | "edge" | "brave" | "arc" | "vivaldi" | "chromium" | "firefox" | "safari";
  /** Institutional access: the institution, and the browser route for PDFs and its pace. */
  access?: import("../shared/access").AccessSetting;
}
export interface AppInfo {
  version: string;
  electron: string;
  platform: string;
  userData: string;
  workspaceParent: string;
  modelDir: string;
  zoteroDir: string;
  zoteroFound: boolean;
  /** Bundled third-party notices, when present in this build. */
  notices: string | null;
}
export interface WorkspaceSummary {
  id: string;
  name: string;
  root: string;
  icon?: string | null;
  color?: string | null;
}

export interface Bridge extends Partial<RendererActionBridge> {
  keyboardRecording?(recording: boolean): void;
  viewCommands?(viewId: string): Promise<import("./commands/registry").CommandMetadata[]>;
  runViewCommand?(viewId: string, id: string): Promise<unknown>;
  runShellCommand?(id: string): void;
  syncCommands?(metadata: unknown): void;
  syncMenubar?(entries: unknown): void;
  appSettings(): Promise<{ settings: AppSettings; info: AppInfo }>;
  setAppSettings(patch: Partial<AppSettings>): Promise<AppSettings>;
  workspaces(): Promise<WorkspaceSummary[]>;
  addWorkspace(): Promise<WorkspaceSummary | null>;
  /** Moves a workspace's folder (Settings › This workspace › Location); null when cancelled. */
  moveWorkspace(workspaceId: string): Promise<WorkspaceSummary | null>;
  /** Forgets a workspace (its folder stays); answers with the workspace this window now shows. */
  removeWorkspace?(workspaceId: string): Promise<{ workspaceId: string }>;
  tabAction(action: string, payload?: unknown): Promise<unknown>;
  /** This window's numeric id for explicit ui.* catalogue calls (renderer/actions-shell.ts). */
  actionWindowId?(): number;
  /** The office actions' catalogue (main/office-actions.ts, docs/office/actions.md). */
  officeActions(kind?: string): Promise<{ name: string; title: string; description: string; kinds: string[]; mutates: boolean; params: unknown; result: unknown }[]>;
  /** Runs an office action by name (`document.info`, `citations.cite`…). */
  officeAction<T = unknown>(name: string, params?: Record<string, unknown>): Promise<T>;
  officeCommentRecords?(op: "list" | "put", workspaceId: string, path: string, record?: unknown): Promise<unknown>;
  /** Versioned catalogue and explicit-parameter action calls (B1). */
  actions(workspaceId: string): Promise<ActionCatalogue>;
  action<T = unknown>(name: string, params: Record<string, unknown>, options?: import("../shared/actions").ActionTransportOptions): Promise<T>;
  /** Kept for the smoke scripts; the renderer imports through library.import.files. */
  importPaths(workspaceId: string, paths: string[], collectionId?: string): Promise<unknown[]>;
  importZotero(options?: ZoteroOptions): Promise<{ workspace: WorkspaceSummary; report: ZoteroReport }>;
  /** The workspace Zotero imports into, created on first use. */
  /** The workspace Zotero imports into or syncs with: `workspaceId`, else the dedicated "Zotero" one. */
  zoteroWorkspace(workspaceId?: string): Promise<WorkspaceSummary>;
  /** Syncs the Zotero workspace now, when sync is on. */
  syncZotero(): Promise<void>;
  /** The bundled Key Sync plugin file; "wake" checks Zotero now; "status", "install", "restart"
   *  and "open" report and drive installing the plugin into Zotero's profile. */
  zoteroPlugin(action?: "wake" | "status" | "install" | "restart" | "open"): Promise<{ file: string | null; install?: ZoteroInstall; error?: string } | null>;
  /** Whether a source's PDF is being looked for because the reader asked to open it. */
  findPdfState?(workspaceId: string, sourceId: string): Promise<{ busy: boolean }>;
  writeClipboard?(data: { text: string; html?: string; rtf?: string }): Promise<void>;
  /** A Quick Look thumbnail as a data URL, or null when the file has none. */
  thumbnail(path: string, size?: number): Promise<string | null>;
  pathForFile(file: File): string;
  /** Starts a drag of files out to other apps (in place of the page's own drag). */
  startFileDrag(paths: string[]): void;
  on(event: string, callback: (value: unknown) => void): () => void;
}
/** What a Zotero import brings across (key-zotero's ImportOptions). */
export interface ZoteroOptions {
  dataDir?: string;
  /** Zotero collection keys; absent for the whole library. */
  collectionKeys?: string[];
  /** Zotero item keys, chosen one by one. */
  itemKeys?: string[];
  attachments: boolean;
  notes: boolean;
  annotations: boolean;
  mirrorCollections: boolean;
  /** A sync also sends changes made in Key to Zotero (set through `writeBack` of the configure command). */
  writeBack?: boolean;
  /** With `writeBack`: also what Key changed on its own, not only edits made by hand (`writeBackAll` of the configure command). */
  writeBackAll?: boolean;
}
export interface ZoteroCounts {
  items: number;
  files: number;
  notes: number;
  annotations: number;
}
export interface ZoteroPreview {
  dataDir: string;
  collections: { key: string; name: string; parentKey?: string | null; items: number; total: number }[];
  library: ZoteroCounts;
  selected: ZoteroCounts;
  unfiled: number;
}
export interface ZoteroConflict {
  title: string;
  what: string;
  detail: string;
}
export interface ZoteroReport {
  items: number;
  added: number;
  updated: number;
  unchanged: number;
  trashed: number;
  restored: number;
  keptDeleted: number;
  collections: number;
  collectionsDeleted: number;
  notes: number;
  notesUpdated: number;
  notesDeleted: number;
  annotations: number;
  linkedFiles: number;
  missingFiles: number;
  skipped: number;
  /** Items whose changes made in Key were written to Zotero. */
  pushed?: number;
  pushFailed?: number;
  unlinked?: number;
  conflictCount: number;
  conflicts: ZoteroConflict[];
}
export interface ZoteroProgress {
  stage: "reading" | "items" | "notes" | "saving" | string;
  done: number;
  total: number;
}
/** One Zotero item, for choosing papers. */
export interface ZoteroItem {
  key: string;
  title: string;
  creators: string;
  year?: number | null;
  itemType: string;
  hasFile: boolean;
  collections: string[];
}
/** How Key reaches Zotero through the Key Sync plugin. */
export type ZoteroConnection = "ok" | "not-running" | "plugin-missing" | "unpaired" | "error" | "off" | "paused";
/** Key Sync in Zotero's profile, as Key's installer sees it. */
export interface ZoteroInstall {
  state: "no-zotero" | "not-installed" | "outdated" | "pending" | "installed" | "disabled" | "incompatible";
  running: boolean;
  profile: string | null;
  installedVersion: string | null;
  bundledVersion: string | null;
}
export interface ZoteroProbe {
  connection?: ZoteroConnection | null;
  message?: string | null;
  pluginVersion?: string | null;
  zoteroVersion?: string | null;
  libraries: { libraryID: number; name: string; type: string }[];
  defaultLibraryID?: number | null;
  tokenSource?: "given" | "saved" | "found" | "shared" | null;
}
export interface ZoteroSyncStatus {
  configured: boolean;
  paused: boolean;
  connection?: ZoteroConnection | null;
  message?: string | null;
  checkedAt?: number | null;
  syncedAt?: number | null;
  pluginVersion?: string | null;
  zoteroVersion?: string | null;
  libraryID?: number | null;
  libraryName?: string | null;
  options?: ZoteroOptions | null;
  items: number;
  report?: ZoteroReport | null;
  /** Sending changes back: "on", "plugin" (Zotero's plugin cannot write yet) or "read-only". */
  writeBack?: "on" | "plugin" | "read-only" | null;
  /** Changes Zotero could not take last time; the next sync sends them again. */
  pushPending?: boolean;
}
export interface ZoteroSyncOutcome {
  ran: boolean;
  connection?: ZoteroConnection | null;
  message?: string | null;
  report?: ZoteroReport | null;
}
export interface ZoteroStatus {
  options?: ZoteroOptions | null;
  at?: number | null;
  report?: ZoteroReport | null;
}

export { bridge } from "./preload-bridge";

export const KIND_ICON: Record<string, IconName> = {
  pdf: "filePdf",
  web: "globe",
  video: "video",
  audio: "audio",
  image: "image",
  file: "file",
  reference: "reference",
  note: "note",
};
export const KIND_LABEL: Record<string, string> = {
  pdf: "PDFs",
  web: "Web pages",
  video: "Video",
  audio: "Audio",
  image: "Images",
  file: "Files",
  reference: "References",
};
/** The item types the pickers offer, `[id, label]` (Key's table: crates/key-store/src/item_types.rs). */
export const ITEM_TYPES: [string, string][] = itemTypeRegistry.types.filter((t) => t.listed).map((t) => [t.id, t.label]);
export const itemTypeLabel = (type?: string) => ITEM_TYPES.find(([id]) => id === type)?.[1] ?? "Document";

export function creatorName(c: Creator) {
  return c.literal || [c.given, c.family].filter(Boolean).join(" ");
}
/** "Palma, Huseynov & Nayga" / "Palma et al." for list rows. */
export function shortCreators(creators: Creator[]) {
  const authors = creators.filter((c) => !c.role || c.role === "author");
  const list = authors.length ? authors : creators;
  const name = (c: Creator) => c.family || c.literal || c.given || "";
  if (!list.length) return "";
  if (list.length === 1) return name(list[0]);
  if (list.length === 2) return `${name(list[0])} & ${name(list[1])}`;
  return `${name(list[0])} et al.`;
}
export function formatBytes(bytes?: number) {
  if (!bytes) return "";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(value >= 10 || unit === 0 ? 0 : 1)} ${units[unit]}`;
}
export function relativeDate(ms: number) {
  const days = Math.floor((Date.now() - ms) / 86_400_000);
  if (days < 1) return "Today";
  if (days < 2) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: days > 300 ? "numeric" : undefined });
}
/** `[[match]]` markers from the host become <mark> segments. */
export function snippetParts(snippet: string): { text: string; match: boolean }[] {
  return snippet.split(/(\[\[.*?\]\])/g).filter(Boolean).map((part) =>
    part.startsWith("[[") ? { text: part.slice(2, -2), match: true } : { text: part, match: false },
  );
}

/** A source flagged as retracted (or under an expression of concern) the user has not dismissed. */
export function retractionOf(source: Pick<Source, "retracted"> & { retractionKind?: string | null; retractionDismissed?: number | null }) {
  if (source.retractionDismissed) return undefined;
  if (source.retracted === 1) return source.retractionKind === "withdrawal" ? "Withdrawn" : "Retracted";
  if (source.retractionKind === "withdrawal") return "Withdrawn";
  if (source.retractionKind === "expression_of_concern") return "Expression of concern";
  return undefined;
}

export const NOTICE_LABEL: Record<string, string> = {
  retraction: "Retraction notice",
  withdrawal: "Withdrawal notice",
  expression_of_concern: "Expression of concern",
  correction: "Correction",
  erratum: "Erratum",
  corrigendum: "Corrigendum",
  partial_retraction: "Partial retraction",
};
