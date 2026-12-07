/** Deterministic in-memory host. No filesystem, IPC, engines, network or native windows. */
import type { AppInfo, AppSettings, Invoke, Note, Source } from "./library-api";
import itemTypeRegistry from "../../../../../../crates/key-store/item-types.json";
import type { CanvasDoc } from "../../../../../../plugins/org.key.canvas/ui/api";
import type { Highlight } from "./item-actions";
import type { ActionTransportOptions } from "../shared/actions";
import specimenReview from "./shell-review-specimen.json";

export const specimenWorkspace = "b1-specimen";
export const specimenTime = Date.UTC(2026, 10, 30, 12);
export const specimenSources: Source[] = [
  { id: "specimen-memory", kind: "reference", itemType: "article", title: "Memory, sleep and learning", creators: [{ family: "Rivera", given: "Ana" }, { family: "Chen", given: "Lee" }], year: 2024, containerTitle: "Journal of Learning", volume: "12", issue: "3", pages: "41–58", doi: "10.5555/specimen-memory", abstract: "Sleep supports the consolidation of newly learned material. This specimen preserves the library’s metadata, notes and highlight controls.", tags: ["memory", "to read"], properties: { Status: "Reading" }, collections: ["reading"], starred: true, indexStatus: "metadata", indexedChunks: 0, indexTotal: 0, noteCount: 1, annotationCount: 1, addedAt: specimenTime - 86400000, updatedAt: specimenTime, enrichStatus: "done" },
  { id: "specimen-methods", kind: "reference", itemType: "book", title: "Methods for everyday research", creators: [{ family: "Okafor", given: "Sam" }], year: 2023, publisher: "Example Press", tags: ["methods"], properties: {}, collections: [], starred: false, indexStatus: "metadata", indexedChunks: 0, indexTotal: 0, noteCount: 0, annotationCount: 0, addedAt: specimenTime - 172800000, updatedAt: specimenTime, enrichStatus: "done" },
  { id: "specimen-open", kind: "web", itemType: "webpage", title: "An introduction to open science", creators: [{ literal: "Open Research Group" }], year: 2025, url: "https://example.test/open-science", tags: ["methods"], properties: {}, collections: ["reading"], starred: false, indexStatus: "ready", indexedChunks: 8, indexTotal: 8, noteCount: 0, annotationCount: 0, addedAt: specimenTime - 259200000, updatedAt: specimenTime, enrichStatus: "done" },
];
/** A retracted article, read only by its own page (the library list keeps its three sources). */
export const specimenRetractedId = "specimen-retracted";
const specimenRetracted: Source = { ...specimenSources[0], id: specimenRetractedId, title: "Overnight recall after a single nap", doi: "10.5555/specimen-retracted", tags: [], collections: [], starred: false, noteCount: 0, annotationCount: 0, retracted: 1, retractionKind: "retraction", retractionNotice: "10.5555/specimen-retraction-notice", retractionDate: "2026-09-14" };
/** What "Update metadata…" finds for the first two sources. */
const specimenProposals = [
  { id: "specimen-memory", title: "Memory, sleep and learning", via: "openalex", published: null, changes: [
    { field: "containerTitle", label: "Journal", old: "Journal of Learning", new: "Journal of Sleep and Learning", edited: false, selected: true },
    { field: "pages", label: "Pages", old: "41–58", new: "41–59", edited: true, selected: false },
  ] },
  { id: "specimen-methods", title: "Methods for everyday research", via: "crossref", changes: [
    { field: "year", label: "Year", old: 2023, new: 2024, edited: false, selected: true },
  ], published: { doi: "10.5555/specimen-methods-2", venue: "Research Methods Review", year: 2024, sourceId: null } },
];
export const specimenNote: Note = {
  id: "specimen-note", sourceId: specimenSources[0].id, title: "Reading notes", createdAt: specimenTime, updatedAt: specimenTime,
  body: '# Reading notes\n\nSleep and memory are closely related. **Compare the methods** before drawing a conclusion.\n\n## Questions\n\n- How was recall measured?\n- Was the follow-up long enough?\n\n```callout tone="tip"\nCheck the sample and the comparison group.\n```\n\n```quote source="specimen-memory" page="0"\nSleep supports the consolidation of newly learned material.\n```\n\nSee [the source](key://source/specimen-memory).',
};
export const specimenHighlights: Highlight[] = [{ id: "specimen-highlight", text: "Sleep supports the consolidation of newly learned material.", comment: "Compare the follow-up measures.", color: "orange", anchor: { pages: [{ page: 0 }] } }];
export const specimenCanvas: CanvasDoc = {
  version: 1,
  nodes: [
    { id: "question", type: "shape", shape: "rect", text: "Research question", color: "blue", x: 0, y: 0, w: 240, h: 120 },
    { id: "evidence", type: "item", ref: { kind: "source", id: specimenSources[0].id }, title: specimenSources[0].title!, x: 340, y: 0, w: 280, h: 200, face: "abstract" },
    { id: "next", type: "text", text: "Compare methods\nCheck the follow-up", color: "ink", x: 80, y: 270, w: 310, h: 110 },
  ],
  edges: [{ id: "supports", from: { node: "question" }, to: { node: "evidence" }, label: "Evidence", color: "ink" }],
};
export const specimenSettings: AppSettings = { theme: "light", onboarded: true, layoutModel: true, zoteroSync: false, openalex: true, openalexMailto: "", openalexApiKey: "", webProviders: {}, addFromSource: "ask", keyboard: { keymap: {}, vim: false } };
/** Settings › Library access (org.key.access's actions): one browser connected, Zotero's proxy found. */
const specimenAccess: Record<string, unknown> = {
  "access.status.get": { listening: true, available: true, browsers: [{ id: "chrome", name: "Google Chrome", connected: true, version: "1.4.0" }], installed: [{ id: "chrome", name: "Google Chrome" }, { id: "firefox", name: "Firefox" }] },
  "access.platform.list": { platforms: [{ id: "elsevier", name: "Elsevier" }, { id: "springer", name: "Springer Nature" }, { id: "wiley", name: "Wiley" }] },
  "access.proxy.list": { proxies: [{ name: "LSE Library", hosts: ["sciencedirect.example", "wiley.example"], enabled: true }] },
};
/** The same pane's app-scoped actions, which name no workspace: the floating button's settings (org.key.browser-bridge). */
const specimenAppAccess: Record<string, unknown> = {
  "browserBridge.pill.get": { settings: { enabled: true, categories: { academic: true, preprint: true, book: true, video: true, news: false, editors: true }, allow: [], block: [] }, changedAt: 1 },
};
export const specimenInfo: AppInfo = { version: "0.1.0", electron: "43.3.0", platform: "darwin", userData: "/fixture/Key", workspaceParent: "/fixture/Workspaces", modelDir: "/fixture/Models", zoteroDir: "", zoteroFound: false, notices: null };

// A valid, original, one-page PDF. The real PDF.js reader asks our host for byte ranges.
export function specimenPdf(): Uint8Array {
  const stream = "BT /F1 20 Tf 60 710 Td (Memory, sleep and learning) Tj 0 -38 Td /F1 12 Tf (A deterministic PDF reader specimen.) Tj ET\n";
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", `<< /Length ${stream.length} >>\nstream\n${stream}endstream`];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => { const offset = pdf.length; pdf += `${index + 1} 0 obj\n${object}\nendobj\n`; return offset; });
  const xref = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.map(offset => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}

/** Settings › Key’s AI: Anthropic chosen with a key set, two others to choose from. */
const specimenAiModels = [
  { id: "claude-haiku-4-5", label: "Claude Haiku", summary: "Fast and inexpensive. Good for most fill recipes.", price: [1, 5] as [number, number], recommended: true },
  { id: "claude-sonnet-4-5", label: "Claude Sonnet", summary: "More careful with hard extractions; slower and costs more.", price: [3, 15] as [number, number] },
];
const specimenAiListing = {
  current: "anthropic",
  status: { configured: true, available: true, provider: "anthropic", providerName: "Anthropic (Claude)", model: "claude-haiku-4-5", local: false },
  storage: { backend: "keychain", locked: false },
  providers: [
    { id: "anthropic", name: "Anthropic (Claude)", summary: "Claude models. Careful readers of long papers.", protocol: "anthropic", keyRequired: true, keyUrl: "https://console.anthropic.com/settings/keys", keyUrlLabel: "console.anthropic.com", baseUrl: "https://api.anthropic.com", defaultBaseUrl: "https://api.anthropic.com", model: "claude-haiku-4-5", models: specimenAiModels, key: { set: true, hint: "7f3a" } },
    { id: "openai", name: "OpenAI", summary: "GPT models. Widely used, quick to set up.", protocol: "openai", keyRequired: true, keyUrl: "https://platform.openai.com/api-keys", keyUrlLabel: "platform.openai.com", baseUrl: "https://api.openai.com/v1", defaultBaseUrl: "https://api.openai.com/v1", model: "gpt-4.1-mini", models: [{ id: "gpt-4.1-mini", label: "GPT-4.1 mini", summary: "Fast and inexpensive. Good for most fill recipes.", price: [0.4, 1.6], recommended: true }], key: { set: false } },
    { id: "ollama", name: "Ollama (on this Mac)", summary: "Models that run on this Mac. Nothing leaves it.", protocol: "openai", local: true, editableUrl: true, keyRequired: false, baseUrl: "http://127.0.0.1:11434/v1", defaultBaseUrl: "http://127.0.0.1:11434/v1", model: "llama3.1", models: [{ id: "llama3.1", label: "Llama 3.1 8B", summary: "Runs locally; nothing leaves this Mac. Slower than cloud models.", price: [0, 0], recommended: true }], key: { set: false } },
  ],
};
/** Settings › Web & browser: three catalogues and the web chain with one engine. */
const specimenWebProviders = [
  { id: "openalex", label: "OpenAlex", icon: "databaseSearch", apiKey: false, enabled: true, lookup: true, filters: ["year", "type", "openAccess"], kind: "catalogue" },
  { id: "semanticscholar", label: "Semantic Scholar", icon: "databaseSearch", apiKey: true, keyHelp: "Optional. A key raises the rate limit.", enabled: true, lookup: true, filters: ["year"], kind: "catalogue" },
  { id: "crossref", label: "Crossref", icon: "databaseSearch", apiKey: false, enabled: false, lookup: true, filters: ["year", "type"], kind: "catalogue" },
  { id: "brave", label: "Brave Search", icon: "search", apiKey: true, keyRequired: true, enabled: true, lookup: false, kind: "engine", engine: { service: "brave", hasKey: true, turnedOn: true, scholarly: true, reader: false, needsBaseUrl: false, maxResults: 20, pricingUrl: "https://brave.com/search/api/" } },
  { id: "web", label: "Web", icon: "globe", apiKey: false, enabled: true, lookup: false, kind: "chain", chain: { order: ["brave"], on: ["brave"], fallback: "next", scholarly: false } },
];
/** Two works the catalogues find for "sleep memory". */
const specimenWebResults = [
  { provider: "openalex", providerId: "W1", title: "Sleep and memory consolidation: a review", authors: ["Jan Born", "Ines Wilhelm"], year: 2023, venue: "Nature Reviews Neuroscience", abstract: "Sleep supports the consolidation of memories formed during the day. This review brings together findings from behavioural, physiological and imaging studies.", doi: "10.5555/sleep-review", ids: { openalex: "W1" }, citedBy: 412, openAccess: true, type: "journal-article" },
  { provider: "openalex", providerId: "W2", title: "Spaced practice and overnight retention", authors: ["Priya Shah"], year: 2025, venue: "Journal of Learning", abstract: "Students who spaced their practice remembered more a week later.", doi: "10.5555/spaced-practice", ids: { openalex: "W2" }, citedBy: 18, openAccess: false, type: "journal-article" },
];
/** The on-device models: the search model ready, the layout model not downloaded yet. */
const specimenModel = (id: string, name: string, title: string, purpose: string, size: number, state: string) => ({
  id, name, title, purpose, repo: `JonasWeinert/key-${id}`, revision: "0000000", cardUrl: `https://huggingface.co/JonasWeinert/key-${id}`, license: "Apache-2.0",
  licenseUrl: "https://www.apache.org/licenses/LICENSE-2.0", upstream: "https://huggingface.co/", size, state, received: state === "ready" ? size : 0, total: size,
  error: null, retryAt: null, path: state === "ready" ? `/fixture/Models/${id}` : null, diskBytes: state === "ready" ? size : 0, source: state === "ready" ? "Key's repository (huggingface.co)" : null, fromUpstream: false,
});
const specimenModels = {
  root: "/fixture/Models", autoDownload: true, ownSourcesOnly: false, diskBytes: 309855456,
  models: [
    specimenModel("embeddinggemma-2-q8", "Search model", "EmbeddingGemma 2 (GGUF, Q8_0)", "Finds passages by meaning when you search.", 309855456, "ready"),
    specimenModel("pp-doclayoutv4-int8", "PDF layout model", "PP-DocLayoutV4 (ONNX, int8)", "Finds headings, columns, tables, figures, footnotes, references and reading order in PDFs.", 63312950, "missing"),
  ],
};

/** `sources` replaces the fixture library (the site icon specimen shows its own). */
export function createActionSpecimenHost(options: { sources?: Source[]; counts?: Record<string, number> } = {}) {
  const sources = structuredClone(options.sources ?? specimenSources), note = structuredClone(specimenNote);
  const actionCalls: { name: string; params: Record<string, unknown>; options?: ActionTransportOptions }[] = [];
  const calls: { command: string; args?: Record<string, unknown>; workspaceId?: string }[] = [];
  const unexpected: string[] = [];
  const pdf = specimenPdf();
  const counts = { all: sources.length, trashed: 0, starred: 1, unfiled: 1, ready: 1, indexing: 0, attention: 0, ...options.counts };
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>, workspaceId?: string) => {
    calls.push({ command, args, workspaceId });
    let result: unknown;
    switch (command) {
      case "store_sources": result = { items: sources, total: sources.length, nextOffset: null, counts }; break;
      case "store_source": case "store_refresh": result = args?.id === specimenRetractedId ? specimenRetracted : sources.find(source => source.id === args?.id) ?? null; break;
      case "store_refresh_metadata": result = specimenProposals; break;
      case "store_collections": result = [{ id: "reading", name: "Reading", parentId: null, position: 0, sourceCount: 2 }]; break;
      case "store_facets": result = { tags: [{ value: "memory", count: 1 }, { value: "methods", count: 2 }], itemTypes: [{ value: "article", count: 1 }], kinds: [], years: [] }; break;
      case "store_status": result = { model: { state: "ready", received: 0, total: 0 }, busy: false, vectors: 8, counts }; break;
      case "store_duplicates_summary": result = { count: 0 }; break;
      case "store_retractions": result = { flagged: 0, unseen: 0, checked: sources.length, items: [] }; break;
      case "store_zotero_plugin_status": result = null; break;
      // The reference managers' panels and settings: one EndNote library found, nothing followed yet.
      case "store_zotero_status": case "store_zotero_location": result = null; break;
      case "store_endnote_libraries": result = { libraries: [{ path: "/fixture/Documents/Thesis.enl", name: "Thesis", modifiedAt: specimenTime }] }; break;
      case "store_endnote_status": result = { configured: false }; break;
      case "store_endnote_preview": result = { path: args?.path, name: "Thesis", references: 412, files: 236, groups: [{ id: "1", name: "Chapter 2 · Sleep", references: 58 }, { id: "2", name: "Methods", references: 31 }] }; break;
      case "store_bib_links": result = { links: [] }; break;
      // No agent made anything in the specimen library.
      case "store_agent_provenance": result = { fields: {}, tags: {}, changes: [] }; break;
      // Settings › This workspace › Export: the style, the key pattern and one file kept exported.
      case "store_cite_styles": result = { styles: [
        { id: "apa", title: "American Psychological Association 7th edition", shortTitle: "APA", format: "author-date", class: "in-text", bundled: true, fields: ["psychology", "generic-base"] },
        { id: "chicago-author-date", title: "Chicago Manual of Style 17th edition (author-date)", format: "author-date", class: "in-text", bundled: true, fields: ["generic-base"] },
        { id: "nature", title: "Nature", format: "numeric", class: "in-text", bundled: true, fields: ["science"] },
        { id: "vancouver", title: "Vancouver", format: "numeric", class: "in-text", bundled: true, fields: ["medicine"] },
        { id: "journal-of-sleep-research", title: "Journal of Sleep Research", format: "author-date", class: "in-text", bundled: false, parent: "apa", fields: ["medicine"] },
      ], locales: [{ code: "en-GB", name: "English (UK)" }, { code: "en-US", name: "English (US)" }], folder: "/fixture/Citation Styles", style: "apa", locale: "en-GB", data: { available: true, styles: 4, locales: 2 } }; break;
      case "store_cite_render": {
        const entry = "Rivera, M., &amp; Okafor, T. (2024). Memory, sleep and learning. <i>Journal of Sleep Research</i>, <i>33</i>(2), 112–130.";
        result = { citations: [{ text: "(Rivera & Okafor, 2024)", html: "(Rivera &amp; Okafor, 2024)", rtf: "" }], bibliography: { entries: [{ id: specimenSources[0].id, text: "", html: entry, rtf: "" }], text: "", html: entry, rtf: "", hangingIndent: true }, noteStyle: false, missing: [] };
        break;
      }
      case "store_citation_key_pattern": result = { pattern: "auth.lower + year", default: "auth.lower + year" }; break;
      case "store_citation_key_preview": result = { valid: true, examples: [["Memory, sleep and learning", "rivera2024"], ["Spaced practice in the classroom", "okafor2023"]] }; break;
      case "store_autoexport_targets": result = [{ id: "t1", collectionId: null, format: "bibtex", path: "/fixture/Thesis/references.bib", options: {}, lastWritten: specimenTime, lastChecked: specimenTime, lastError: null, count: 248 }]; break;
      case "store_zotero_preview": result = { dataDir: "/fixture/Zotero", collections: [{ key: "SLEEP001", name: "Sleep and memory", parentKey: null, items: 86, total: 86 }, { key: "METHODS1", name: "Methods", parentKey: null, items: 24, total: 24 }], library: { items: 1240, files: 812, notes: 140, annotations: 2310 }, selected: { items: 1240, files: 812, notes: 140, annotations: 2310 }, unfiled: 318 }; break;
      case "store_workspace_settings": result = { own: { citationStyle: null, citationLocale: null, lookups: null, findPdfOnAdd: null, addFromSource: null }, app: { citationStyle: "apa", citationLocale: "en-GB", lookups: true }, effective: { citationStyle: "apa", citationLocale: "en-GB", lookups: true, findPdfOnAdd: true, addFromSource: "ask", battery: "low" } }; break;
      case "workspace_attributes": result = [{ name: "Status", type: "select", options: ["Reading", "Done"] }]; break;
      case "store_fill_marks": result = { cells: {}, recipes: [] }; break;
      case "store_fill_source_cells": result = {}; break;
      // Settings › Accounts & API keys: no keys stored yet, and the connectors built into Key.
      case "services_list": result = { storage: { backend: "keychain", reason: "", locked: false }, services: [] }; break;
      case "db_connectors_status": result = { sequence: 0, origin: "baseline", updatesConfigured: true, connectors: 26, lastCheckAt: Date.parse("2026-11-29T09:00:00Z"), lastResult: "current" }; break;
      case "review_links_for_source": case "review_link_suggestions_for_source": result = []; break;
      case "source_conflicts": result = { id: args?.id, title: sources[0].title, via: null, changes: [] }; break;
      case "find_pdf_page": case "saved_page_find": result = null; break;
      case "store_filter_fields": case "store_suggest": case "store_versions": case "store_full_texts": result = []; break;
      case "library_annotations": result = args?.hash === sources[0].id ? specimenHighlights : []; break;
      case "store_index_priority": result = true; break;
      // A search field warms the shared search server when it gets focus.
      case "store_index_control": result = true; break;
      case "store_notes": result = args?.sourceId === sources[0].id ? [note] : []; break;
      case "store_note": result = args?.id === note.id ? note : null; break;
      case "store_links": result = { outgoing: [], backlinks: [] }; break;
      case "store_cited_in": result = { items: [] }; break;
      case "store_source_graph": result = { people: [], topics: [], keywords: [], grants: [], references: [], citedBy: [] }; break;
      case "store_reading": result = { status: "reading", manual: false, page: 0, pageCount: 1, pagesRead: 1 }; break;
      case "store_related": result = { manual: [], cites: [], citedBy: [], versions: [] }; break;
      case "store_canvas": result = { id: "specimen-canvas", title: "Research map", doc: specimenCanvas }; break;
      case "library_source_range": {
        if (args?.hash !== "specimen-pdf" || !Number.isInteger(args.offset) || !Number.isInteger(args.length)) throw Error("Invalid PDF range request");
        result = pdf.slice(Number(args.offset), Number(args.offset) + Number(args.length)).buffer; break;
      }
      // Settings › Key’s AI, Web & browser and the on-device models.
      case "ai_providers": result = specimenAiListing; break;
      case "ai_models": result = { suggested: specimenAiListing.providers[0].models, live: ["claude-haiku-4-5", "claude-sonnet-4-5", "claude-opus-4-1"] }; break;
      case "web_providers": result = specimenWebProviders; break;
      case "store_models": result = specimenModels; break;
      case "pdf_ocr_text": result = { pages: [] }; break;
      default: unexpected.push(command); throw Error(`Unmocked specimen host command: ${command}`);
    }
    return structuredClone(result) as T;
  };
  const key = {
    invoke,
    action: async <T,>(name: string, params: Record<string, unknown>, options?: ActionTransportOptions): Promise<T> => {
      actionCalls.push(structuredClone({ name, params, options }));
      // Fixture adapter only. Production routes and schemas come from the Rust catalogue.
      const commands: Record<string, string> = {
        "link.get": "store_links", "pdf.ocr.text": "pdf_ocr_text", "link.targets": "store_link_targets", "link.highlightUses": "store_highlight_uses",
        "fill.marks": "store_fill_marks", "fill.sourceCells": "store_fill_source_cells",
        "library.source.graph": "store_source_graph", "metadata.metrics.get": "store_refresh", "metadata.enrich": "store_enrich", "library.property.list": "workspace_attributes", "library.source.get": "store_source", "library.source.list": "store_sources", "library.source.facets": "store_facets",
        "library.source.search": "store_search", "library.source.create": "store_create", "library.source.update": "store_edit",
        "library.source.trash": "store_trash", "library.source.delete": "store_delete", "search.index.prioritize": "store_index_priority",
        "search.index.status": "store_status", "library.status.get": "store_status", "search.index.control": "store_index_control", "library.collection.list": "store_collections",
        "library.collection.create": "store_collection_create", "library.collection.update": "store_collection_update",
        "library.collection.delete": "store_collection_delete", "library.collection.reorder": "store_collection_reorder",
        "library.collection.setMembership": "store_membership", "note.get": "store_note", "note.list": "store_notes",
        "note.save": "store_note_save", "annotation.highlight.list": "library_annotations", "library.person.get": "store_person", "library.venue.get": "store_venue", "library.topic.get": "store_topic", "library.tag.get": "store_tag", "note.metadata": "store_note_meta", "note.delete": "store_note_delete",
        "workspace.uiState.get": "store_ui_get", "workspace.uiState.set": "store_ui_set", "history.undo": "store_undo", "history.redo": "store_redo", "library.source.provenance": "store_agent_provenance",
        "library.duplicate.summary": "store_duplicates_summary", "metadata.retraction.list": "store_retractions", "metadata.preview": "store_refresh_metadata", "library.version.list": "store_versions",
        "library.reading.get": "store_reading", "library.relation.list": "store_related",
        // Item 13: files, media, import and citations.
        "library.source.conflicts": "source_conflicts", "library.cite.citedIn": "store_cited_in",
        "library.cite.render": "store_cite_render", "library.cite.styles": "store_cite_styles", "library.cite.check": "store_cite_check",
        "library.cite.links": "store_cite_links", "library.cite.attribution": "store_cite_attribution", "library.reading.set": "store_set_reading_status",
        "library.zotero.pluginStatus": "store_zotero_plugin_status", "library.zotero.status": "store_zotero_status", "library.zotero.webApi.status": "store_zotero_status", "library.zotero.location": "store_zotero_location",
        "library.endnote.libraries": "store_endnote_libraries", "library.endnote.status": "store_endnote_status", "library.endnote.preview": "store_endnote_preview", "library.bibFile.list": "store_bib_links",
        "library.citationKey.pattern": "store_citation_key_pattern", "library.citationKey.preview": "store_citation_key_preview", "library.autoExport.targets": "store_autoexport_targets", "workspace.settings.get": "store_workspace_settings", "library.zotero.preview": "store_zotero_preview",
        // Item 15: canvases and source details.
        "library.canvas.list": "store_canvases", "library.canvas.get": "store_canvas", "library.canvas.save": "store_canvas_save", "library.canvas.delete": "store_canvas_delete",
        "library.source.details": "library_metadata_details",
        "library.review.linksForSource": "review_links_for_source", "review.links.forSource": "review_links_for_source", "review.links.suggestionsForSource": "review_link_suggestions_for_source", "library.review.linkSuggestionsForSource": "review_link_suggestions_for_source",
        // Settings › Accounts & API keys: database search's connectors (org.key.literature).
        "literature.connector.status": "db_connectors_status",
        // Settings › Web & browser (org.key.web).
        "web.providers": "web_providers",
        // Settings › Key’s AI and the on-device models (org.key.ai).
        "ai.providers": "ai_providers", "ai.models": "ai_models", "models.list": "store_models",
      };
      // The shell's own window chrome: overlays draw no native frames here; titles change nothing.
      if (name === "ui.overlay.open") return { frames: [] } as T;
      // Settings › Agents: no agents installed, no threads, the balanced permissions.
      if (name === "agent.providers" || name === "agent.threads") return [] as T;
      if (name === "agent.neverShare") return { tags: [], collections: [] } as T;
      if (name === "agent.permissions") return { policy: { library: "allow", notes: "ask", files: "ask", commands: "ask", tools: "ask", permanent: "ask" }, preset: "balanced", grants: [], decisions: [] } as T;
      if (Object.hasOwn(specimenAccess, name) && params.workspaceId === specimenWorkspace) return structuredClone(specimenAccess[name]) as T;
      if (Object.hasOwn(specimenAppAccess, name)) return structuredClone(specimenAppAccess[name]) as T;
      if (name === "ui.overlay.close" || name === "ui.pane.setTitle" || name === "ui.pane.state" || name === "ui.pane.saved") return null as T;
      // Key's item types, in Key's order (no workspace reordered them).
      if (name === "library.itemType.list") return structuredClone(itemTypeRegistry) as T;
      // The reader: no recognised text (the fixture PDF has its own), no read-aloud voices, the
      // workspace's default highlight colours (org.key.ocr, org.key.pdf, org.key.annotations).
      if (name === "pdf.ocr.text") return { pages: [] } as T;
      if (name === "pdf.readAloud.voices") return { voices: [] } as T;
      if (name === "annotation.palette.list") return [] as T;
      // The workspace's Sources and Export pages: nobody to merge, Markdown export off, no
      // device folder chosen (org.key.library, org.key.ereader).
      if (name === "library.person.merge.suggestions") return [] as T;
      if (name === "library.export.markdown.config") {
        const config = { folder: null, filePattern: "{{authors}} {{year}} - {{title}}", template: null, frontMatter: ["title", "authors", "year", "citekey", "doi"], groupBy: "page", sortBy: "page", mode: "off", yourNotes: true, deleted: "mark", collectionId: null, exportNotes: false, notesFolder: null, pandoc: false };
        return { config, defaults: { template: "# {{title}}\n", pattern: config.filePattern, fields: ["title", "authors", "year", "citekey", "journal", "doi", "tags", "collections"] } } as T;
      }
      if (name === "library.export.markdown.status") return { mode: "off", folder: null, last: null, conflicts: [], removed: [] } as T;
      if (name === "library.export.markdown.preview") return { empty: true } as T;
      if (name === "ereader.device.folder") return { folder: null } as T;
      // No highlight of the fixture PDF is an idea yet (org.key.ideas's promoted marks).
      if (name === "ideas.promoted") return [] as T;
      // No reading lists yet (org.key.reading): the library shows no Reading lists tab.
      if (name === "reading.list.list") return { lists: [] } as T;
      // No passages wait for a source's note in the specimen.
      if (name === "ui.note.takeAppends") return { appends: [] } as T;
      // One plugin's queryable field (a hidden library column, a row in the inspector).
      if (name === "plugin.data.columns") return [{ key: "org.example.replications#state", plugin: "org.example.replications", field: "state", label: "Replication", type: "select", options: ["replicated", "failed", "pending"] }] as T;
      if (name === "plugin.data.columnValues") return Object.fromEntries((params.ids as string[]).map((id) => [id, { "org.example.replications#state": "replicated" }])) as T;
      if (!commands[name] || params.workspaceId !== specimenWorkspace) {
        unexpected.push(`action:${name}`); throw Error(`Unmocked specimen action: ${name}`);
      }
      const { workspaceId, ...args } = params;
      // As crates/key-actions/src/cite.rs: public links name the action's workspace in the handler's arguments.
      if (name === "library.cite.render") { const links = args.links; delete args.links; if (links === true) args.workspaceId = workspaceId; }
      if (name === "library.cite.links") args.workspaceId = workspaceId;
      return key.invoke<T>(commands[name], name === "metadata.metrics.get" ? { ...args, kind: "source" } : args, workspaceId as string);
    },
    on: (event: string, callback: (payload: unknown) => void) => {
      const set = listeners.get(event) ?? new Set(); listeners.set(event, set); set.add(callback);
      return () => { set.delete(callback); };
    },
    appSettings: async () => ({ settings: structuredClone(specimenSettings), info: specimenInfo }),
    readerReady: async () => ({ source: { hash: "specimen-pdf", size: pdf.byteLength, title: "Memory, sleep and learning" }, workspaceId: specimenWorkspace }),
    readerState: () => {},
    nativeEditHistory: () => {},
    actionWindowId: () => 1,
    tabAction: async (action: string) => {
      if (action === "global-overlay-open") return { frames: [] };
      if (["global-overlay-close", "content-title"].includes(action)) return null;
      unexpected.push(`tabAction:${action}`); throw Error(`Unmocked specimen tab action: ${action}`);
    },
  };
  return { invoke, key, calls, actionCalls, unexpected };
}

/** A whole shell window (App: sidebar, tab strip, content and status bar) on the same
 *  deterministic data. Its one tab shows `section`; every bridge call it makes is answered
 *  here, and anything else is recorded as unexpected, as for the view specimens. */
const specimenRetention = { unreadDays: 90, readDays: 30, dismissedDays: 7 };
const specimenArxiv = [{ code: "cs.LG", name: "Machine learning", url: "https://rss.arxiv.org/rss/cs.LG" }, { code: "q-bio.NC", name: "Neurons and cognition", url: "https://rss.arxiv.org/rss/q-bio.NC" }];
const specimenSubscriptions = [
  { id: "sub-journal", kind: "venue", title: "Journal of Sleep Research", config: { openalexId: "S1" }, intervalMinutes: 720, paused: false, createdAt: Date.parse("2026-10-01T09:00:00Z"), checkedAt: Date.parse("2026-11-30T10:00:00Z"), nextAt: null, failures: 0, lastError: null, unread: 2, total: 6, lastItemAt: Date.parse("2026-11-29T08:00:00Z"), problem: null },
  { id: "sub-author", kind: "author", title: "Jan Born", config: { openalexId: "A1" }, intervalMinutes: 720, paused: false, createdAt: Date.parse("2026-10-02T09:00:00Z"), checkedAt: Date.parse("2026-11-30T10:00:00Z"), nextAt: null, failures: 0, lastError: null, unread: 1, total: 3, lastItemAt: Date.parse("2026-11-28T08:00:00Z"), problem: null },
];
const inboxItem = (id: string, title: string, authors: string[], venue: string, published: string, subscription: (typeof specimenSubscriptions)[number] | null, extra: Record<string, unknown> = {}) => ({
  id, work: { title, authors, year: Number(published.slice(0, 4)), venue, doi: `10.5555/${id}`, type: "article", published }, published, foundAt: Date.parse(`${published}T12:00:00Z`),
  read: false, saved: false, dismissed: false, sourceId: null, added: false, inLibrary: null,
  subscriptions: subscription ? [subscription.title] : [], subscriptionIds: subscription ? [subscription.id] : [], origin: null, ...extra,
});
const specimenInbox = {
  items: [
    inboxItem("i1", "Sleep spindles and overnight memory consolidation", ["Ana Ruiz", "Jan Born"], "Journal of Sleep Research", "2026-11-29", specimenSubscriptions[0]),
    inboxItem("i2", "Targeted memory reactivation during slow-wave sleep", ["Jan Born", "Lea Weber"], "Nature Neuroscience", "2026-11-28", specimenSubscriptions[1]),
    inboxItem("i3", "Napping, learning and the adolescent brain", ["Priya Shah"], "Journal of Sleep Research", "2026-11-27", null, { origin: { kind: "web-search", label: "napping learning", query: "napping learning", at: Date.parse("2026-11-27T15:00:00Z") } }),
  ],
  total: 3, nextOffset: null, unread: 3, saved: 0,
};

/** A review in screening (org.key.review's gate): written by key-review from invented records
 *  (two reviewers, one database file with a duplicate, three decisions), ids and times fixed. */
const specimenReviewEntry = {
  id: specimenReview.summary.review.id, name: specimenReview.summary.review.name, createdAt: specimenReview.summary.review.createdAt, updatedAt: specimenReview.summary.review.updatedAt,
  archived: false, records: 5, included: 0, taDone: 2, taEligible: 5, ftDone: 0, ftEligible: 1,
};

/** Packages' own data for the shell specimens of their section (plugins/<id>/specimen/shell.ts),
 *  found by glob as the shell finds their ui/, so nothing here names a package. */
type PackageShellSpecimen = { section: string; content: Record<string, unknown>; actions(): (name: string, params: Record<string, unknown>) => Promise<unknown> | undefined };
const packageShellSpecimens = Object.values(import.meta.glob<{ shellSpecimen: PackageShellSpecimen }>("../../../../../../plugins/org.key.*/specimen/shell.ts", { eager: true })).map((m) => m.shellSpecimen);
/** The content a package gives its section's shell specimen tab, if any. */
export const packageShellContent = (section: string) => packageShellSpecimens.find((p) => p.section === section)?.content;

export function createShellSpecimenHost(section: string, extra: Record<string, unknown> = {}, settings: Partial<AppSettings> = {}, counts?: Record<string, number>) {
  const base = createActionSpecimenHost({ counts });
  const packageActions = packageShellSpecimens.find((p) => p.section === section)?.actions();
  const { unexpected } = base;
  const workspace = { id: specimenWorkspace, name: "Research", root: "/fixture/Research", color: "#5b7cfa" };
  const content = { section, workspaceId: specimenWorkspace, ...extra };
  const title = typeof extra.title === "string" ? extra.title : { home: "Home", sources: "Library", search: "Search", inbox: "Inbox", databases: "Database search", review: specimenReview.summary.review.name }[section] ?? section;
  const tabs = {
    workspaceId: specimenWorkspace, windowId: "specimen-window", actionWindowId: 1, windowCount: 1,
    windows: [{ windowId: "specimen-window", workspaceId: specimenWorkspace }],
    groups: [{ id: "g1", size: 1, activeTabId: "t1", tabIds: ["t1", "t2"] }], activeGroupId: "g1",
    tabs: [
      { id: "t1", groupId: "g1", title, views: [{ id: "v1", title, kind: section === "sources" ? "library" : section, workspaceId: specimenWorkspace, content }] },
      { id: "t2", groupId: "g1", title: "Reading notes", views: [{ id: "v2", title: "Reading notes", kind: "note", workspaceId: specimenWorkspace, content: { section: "note", workspaceId: specimenWorkspace, noteId: specimenNote.id } }] },
    ],
    activeTabId: "t1", activeViewId: "v1",
  };
  // What the shell asks for besides the views' own data: lists that are empty in this library.
  const shellActions: Record<string, unknown> = {
    "library.project.list": [], "library.record.list": [], "note.list": [specimenNote], "library.canvas.list": [{ id: "specimen-canvas", title: "Research map", updatedAt: specimenTime }],
    "library.review.list": section === "review" ? [specimenReviewEntry] : [], "review.list": [], "library.folder.list": [], "workspace.uiState.get": null, "library.autoExport.targets": [],
    "library.export.markdown.status": null, "fill.driver.active": [],
    "library.cite.styles": { styles: [{ id: "apa", title: "APA 7th edition" }], locales: [{ code: "en-GB", name: "English (UK)" }], style: "apa", locale: "en-GB" },
    "library.find": { titles: [], text: [], meaning: [], pending: false, semantic: false, counts: {}, all: 0 },
    // The tag manager: the library's tags as a tree, nothing to suggest and no history yet.
    "library.tag.list": {
      tags: [{ name: "memory", count: 14 }, { name: "sleep", count: 9 }, { name: "to read", count: 6 }, { name: "methods", count: 5 }, { name: "methods/meta-analysis", count: 3 }, { name: "methods/trials", count: 2 }, { name: "replication", count: 1 }],
      items: [{ id: specimenSources[0].id, title: specimenSources[0].title!, year: 2024, tags: [0, 2] }],
      sourceCount: 24,
      tree: { "methods/meta-analysis": { parent: "methods" }, "methods/trials": { parent: "methods" } },
    },
    // A selected source's preview: its reference in the window's style.
    "library.cite.render": { citations: ["(Rivera & Chen, 2024)"], bibliography: ["Rivera, A., & Chen, L. (2024). Memory, sleep and learning. Journal of Learning, 12(3), 41–58."], links: [] },
    "ui.note.takeAppends": { appends: [] },
    // Sheets over the window: native views draw no frames here.
    "ui.overlay.open": { frames: [] },
    "library.tag.suggest": [], "library.property.list": [], "history.list": { undo: null, redo: null, entries: [] },
    // The Inbox (the library's) and what feeds follows.
    "library.inbox.counts": { unread: 3, fresh: 0, subscriptions: 2 },
    "library.inbox.items": specimenInbox,
    "feeds.subscription.list": specimenSubscriptions,
    "feeds.retention.get": specimenRetention,
    "feeds.fromLibrary": [],
    "feeds.arxivCategories": specimenArxiv,
    "library.review.get": specimenReview.summary, "library.review.prisma": specimenReview.prisma, "library.review.conduct": specimenReview.conduct, "library.review.aiUse": specimenReview.aiUse, "library.review.queue": specimenReview.queue,
    "library.review.stamp": { events: specimenReview.summary.events, last: null },
  };
  const shellCommands: Record<string, unknown> = {
    store_match_identifiers: [],
    store_parse_query: [],
  };
  // The Web pill (org.key.web): what the catalogues found for "sleep memory", merged.
  shellActions["web.search"] = { results: specimenWebResults, total: 2 };
  shellActions["web.merge"] = specimenWebResults.map((result, rank) => ({ ...result, key: `doi:${result.doi}`, foundBy: [result.provider], rank }));
  // Web results: none followed, none saved to the Inbox.
  shellActions["feeds.subscription.find"] = null;
  shellActions["library.inbox.state"] = specimenWebResults.map(() => ({ state: "none" }));
  const action = base.key.action, invoke = base.key.invoke;
  const pluginsOff = new Set<string>();
  const key = {
    ...base.key,
    invoke: async <T,>(command: string, args?: Record<string, unknown>, workspaceId?: string): Promise<T> =>
      Object.hasOwn(shellCommands, command) ? (structuredClone(shellCommands[command]) as T) : invoke<T>(command, args, workspaceId),
    onActionRequest: () => () => {},
    // The kernel's plugin switches, in this window only: what a specimen turns off stays off.
    kernelPlugins: async () => ({ plugins: [...pluginsOff].map((id) => ({ id, state: "disabled" })) }),
    setKernelPlugin: async (id: string, on: boolean) => {
      if (on) pluginsOff.delete(id);
      else pluginsOff.add(id);
      return on ? { enabled: [id] } : { disabled: [id] };
    },
    // Database search shows its sample data (db-search-mock.ts), as without the engine.
    dbSearchMock: section === "databases",
    syncCommands: () => {},
    viewCommands: async () => [],
    workspaces: async () => [structuredClone(workspace)],
    tabs: async () => structuredClone(tabs),
    // Pressing a row (window chrome follows the press); a selected source asks about its PDF.
    tabAction: async (name: string) => (name === "chrome-pressed" ? null : base.key.tabAction(name)),
    findPdfState: async () => ({ busy: false }),
    appSettings: async () => ({ settings: { ...structuredClone(specimenSettings), ...settings }, info: specimenInfo }),
    statusItems: async () => ({}),
    notices: async () => [],
    action: async <T,>(name: string, params: Record<string, unknown>, options?: ActionTransportOptions): Promise<T> => {
      const answered = packageActions?.(name, params);
      if (answered) return (await answered) as T;
      if (Object.hasOwn(shellActions, name)) return structuredClone(shellActions[name]) as T;
      if (name === "library.review.record" && Object.hasOwn(specimenReview.records, String(params.recordId))) return structuredClone(specimenReview.records[String(params.recordId) as keyof typeof specimenReview.records]) as T;
      if (name.startsWith("ui.")) return null as T;
      return action<T>(name, params, options);
    },
  };
  const shell = new Proxy(key as Record<string, unknown>, {
    get(target, property) {
      if (typeof property !== "string" || property in target) return target[property as string];
      return async () => { unexpected.push(`key:${property}`); return null; };
    },
  });
  return { ...base, key: shell as typeof base.key, tabs };
}
