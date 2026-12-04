/** Item 13: typed contracts for documents, workspace entries, the source move, file names,
 * import and citations. Each entry mirrors a Rust spec in crates/key-actions; calls go through
 * `libraryAction`. Linked folders, their files and terminals are org.key.files' (its ui/actions.ts). */
import type { LinkedFile, LinkedFolder } from "../../org.key.files/ui/api";
import type { AutoExportTarget, CitationResolution, CiteItem, Formatted, RenderRequest, Rendered, StyleList, StyleSummary } from "../../org.key.citations/ui/api";
import type { ConflictProposal, MoveResult } from "./source-move";
import type { SourceEntry } from "./EntryTools";
import type { NoteCheckIssue } from "../../org.key.notes/ui/api";
export type { LibraryActionContract } from "../../../apps/key-office/apps/key/src/renderer/actions-library";

/** Zotero's import options (key-zotero ImportOptions). */
interface ZoteroOptions { dataDir?: string | null; collections?: string[] | null; collectionKeys?: string[] | null; itemKeys?: string[] | null; unlinkOutsideScope?: boolean | null; attachments?: boolean | null; notes?: boolean | null; annotations?: boolean | null; mirrorCollections?: boolean | null; writeBack?: boolean | null; writeBackAll?: boolean | null }

declare module "../../../apps/key-office/apps/key/src/renderer/actions-library" {
  interface LibraryActionContract {
    // 13b: documents, workspace entries and the source move.
    "library.document.get": [{ id: string }, LinkedFile | null];
    "library.document.file": [{ path: string }, { id?: string; name: string; absPath: string } | null];
    "library.document.moved": [{ from: string; to: string }, unknown];
    "library.document.source": [{ path: string }, { id: string; title: string; primary: boolean } | null];
    "library.documents.folder": [Record<string, never>, LinkedFolder];
    "library.source.ingest": [{ candidate: Record<string, unknown>; origin?: Record<string, unknown> | null; target?: Record<string, unknown> | null; match?: string | null; inboxWork?: Record<string, unknown> | null }, MoveResult & Record<string, unknown>];
    "library.source.origins": [{ id: string }, unknown];
    "library.source.conflicts": [{ id: string }, ConflictProposal];
    "library.source.conflictCounts": [{ ids: string[] }, Record<string, number>];
    "library.source.resolveConflicts": [{ id: string; apply?: Record<string, unknown> | null; dismiss?: string[] | null }, { affected: number; entry?: { label: string } | null }];
    "library.entries.list": [{ projectId?: string | null; query?: string | null; limit?: number | null; offset?: number | null }, { entries: SourceEntry[]; total: number; nextOffset: number | null }];
    "library.entries.get": [{ id: string }, SourceEntry];
    "library.entries.save": [{ id?: string | null; sourceType: string; title: string; url?: string | null; content?: string | null; properties?: Record<string, unknown> | null; expectedRevision?: number | null; projectId?: string | null }, SourceEntry];
    "library.projectFolders.link": [{ projectId: string; path: string }, { id: string }];
    "library.projectFolders.list": [Record<string, never>, unknown[]];
    "library.projectFolders.scan": [{ id: string; maxEntries?: number | null }, Record<string, unknown>];
    "library.workspace.registerFile": [{ path: string; editor: string; title: string }, Record<string, unknown>];
    // 13c: file names, the readable mirror and Markdown export (results are cast by their views).
    "library.fileNames.rules": [Record<string, never>, unknown];
    "library.fileNames.saveRules": [{ rules: object }, unknown];
    "library.fileNames.preview": [{ rules?: object | null; ids?: string[] | null }, unknown];
    "library.fileNames.renamePlan": [{ ids?: string[] | null; rules?: object | null; folders?: string[] | null }, unknown];
    "library.fileNames.renameApply": [{ renames: object[] }, unknown];
    "library.fileNames.readablePaths": [{ ids: string[] }, string[]];
    "library.fileNames.readableNames": [{ ids: string[] }, Record<string, string>];
    "library.fileMirror.get": [Record<string, never>, unknown];
    "library.fileMirror.configure": [{ config: object }, unknown];
    "library.fileMirror.run": [Record<string, never>, unknown];
    "library.export.markdown.config": [Record<string, never>, unknown];
    "library.export.markdown.configure": [{ config: object }, unknown];
    "library.export.markdown.preview": [{ config?: object | null; sourceId?: string | null }, unknown];
    "library.export.markdown.run": [{ ids?: string[] | null; collectionId?: string | null; changedOnly?: boolean | null; force?: boolean | null; notes?: boolean | null }, unknown];
    "library.export.markdown.render": [{ ids?: string[] | null; collectionId?: string | null; path?: string | null }, unknown];
    "library.export.markdown.status": [Record<string, never>, unknown];
    "library.export.markdown.restore": [{ ids?: string[] | null }, unknown];
    // 13d: web and media address imports (a media source's own actions are org.key.media's).
    "library.source.importUrl": [{ url: string; title?: string | null; collectionId?: string | null }, import("../../../apps/key-office/apps/key/src/renderer/library-api").Source];
    "library.web.clipImport": [{ url: string; html?: string | null; htmlPath?: string | null }, import("../../../apps/key-office/apps/key/src/renderer/library-api").Source];
    "library.web.metadata": [{ url: string; html?: string | null; htmlPath?: string | null }, Record<string, unknown>];
    // 13e: bibliography files, citation keys and automatic exports (results cast by their views).
    "library.bibliography.preview": [{ path?: string | null; text?: string | null; fileName?: string | null; format?: string | null }, unknown];
    "library.bibliography.import": [{ path?: string | null; text?: string | null; fileName?: string | null; format?: string | null; options?: object | null }, unknown];
    "library.bibliography.progress": [Record<string, never>, unknown];
    "library.bibliography.history": [Record<string, never>, unknown[]];
    "library.bibliography.undo": [{ id: string }, unknown];
    "library.bibliography.export": [{ format: string; scope?: object | null; options?: object | null; path?: string | null }, { text?: string; count: number; path?: string }];
    "library.bibliography.copy": [{ format: string; ids?: string[] | null; sources?: unknown[] | null }, string];
    "library.bibliography.upsert": [{ existingPath: string; incomingPath: string }, { text: string }];
    "library.citationKey.get": [{ id: string }, unknown];
    "library.citationKey.set": [{ id: string; key: string; pinned?: boolean | null }, unknown];
    "library.citationKey.pin": [{ id: string; pinned: boolean }, unknown];
    "library.citationKey.regenerate": [{ ids: string[] }, unknown];
    "library.citationKey.pattern": [Record<string, never>, { pattern: string; default: string }];
    "library.citationKey.setPattern": [{ pattern: string; regenerate?: boolean | null }, { pattern: string; default: string; changed?: number }];
    "library.citationKey.preview": [{ pattern: string }, unknown];
    "library.autoExport.targets": [Record<string, never>, AutoExportTarget[]];
    "library.autoExport.save": [{ target: object }, AutoExportTarget];
    "library.autoExport.remove": [{ id: string }, boolean];
    "library.autoExport.run": [{ id?: string | null }, AutoExportTarget[]];
    // 13f: citations.
    "library.cite.render": [RenderRequest & { links?: boolean | null }, Rendered];
    "library.cite.attribution": [{ id: string; page?: string | null; label?: string | null; style?: string | null; locale?: string | null }, Formatted];
    "library.cite.resolve": [{ url: string }, CitationResolution];
    "library.cite.links": [{ citations: { items: CiteItem[] }[]; cslItems?: unknown[] | null }, string[]];
    "library.cite.items": [{ ids: string[] }, unknown[]];
    "library.cite.styles": [Record<string, never>, StyleList];
    "library.cite.installStyle": [{ xml?: string | null; url?: string | null }, StyleSummary];
    "library.cite.removeStyle": [{ id: string }, { removed: boolean }];
    "library.cite.check": [{ style?: string | null; locale?: string | null; citations?: unknown[] | null; bibliographyIds?: string[] | null }, { issues: NoteCheckIssue[] }];
    "library.cite.citedIn": [{ id: string }, { items: import("../../../apps/key-office/apps/key/src/renderer/LinkedFrom").CitedIn[] }];
    // 13g: reference managers and file imports (results cast by their views).
    "library.zotero.preview": [ZoteroOptions, unknown];
    "library.zotero.items": [ZoteroOptions, unknown];
    "library.zotero.import": [ZoteroOptions, unknown];
    "library.zotero.location": [Record<string, never>, string | null];
    "library.zotero.status": [Record<string, never>, unknown];
    "library.zotero.progress": [Record<string, never>, unknown];
    "library.zotero.sync": [{ force?: boolean | null }, unknown];
    "library.zotero.probe": [{ port?: number | null; token?: string | null; tokenFrom?: string[] | null }, unknown];
    "library.zotero.configure": [{ options?: object | null; token?: string | null; port?: number | null; libraryID?: number | null; paused?: boolean | null; writeBack?: boolean | null; writeBackAll?: boolean | null; remove?: boolean | null; tokenFrom?: string[] | null }, unknown];
    "library.zotero.pluginSync": [{ force?: boolean | null; schedule?: boolean | null }, unknown];
    "library.zotero.pluginStatus": [Record<string, never>, unknown];
    "library.zotero.webApi.probe": [{ baseUrl?: string | null }, unknown];
    "library.zotero.webApi.configure": [{ options?: object | null; library?: object | null; userID?: number | null; username?: string | null; paused?: boolean | null; writeBack?: boolean | null; remove?: boolean | null }, unknown];
    "library.zotero.webApi.status": [Record<string, never>, unknown];
    "library.zotero.route": [Record<string, never>, unknown];
    "library.zotero.resolveConflicts": [{ choices: { key: string; name: string; choice: string }[] }, unknown];
    "library.zotero.conflicts": [Record<string, never>, unknown];
    "library.zotero.settleConflict": [{ id: string; choice: string }, unknown];
    "library.endnote.libraries": [Record<string, never>, unknown];
    "library.endnote.preview": [{ path: string }, unknown];
    "library.endnote.import": [{ path: string; options?: object | null }, unknown];
    "library.endnote.configure": [{ path?: string | null; options?: object | null; enabled?: boolean | null; remove?: boolean | null }, unknown];
    "library.endnote.status": [Record<string, never>, unknown];
    "library.endnote.progress": [Record<string, never>, unknown];
    "library.endnote.sync": [{ force?: boolean | null }, unknown];
    "library.bibFile.list": [Record<string, never>, unknown];
    "library.bibFile.link": [{ path: string; collectionId?: string | null; options?: object | null }, unknown];
    "library.bibFile.update": [{ id: string; collectionId?: string | null; options?: object | null; paused?: boolean | null }, unknown];
    "library.bibFile.unlink": [{ id: string }, unknown];
    "library.bibFile.sync": [{ id?: string | null; force?: boolean | null }, unknown];
    "library.import.files": [{ paths: string[]; collectionId?: string | null }, import("../../../apps/key-office/apps/key/src/renderer/library-api").Source[]];
    "library.source.attachFile": [{ id: string; path: string; keepPrevious?: boolean | null; carryFrom?: string | null }, unknown];
    "library.web.applyMetadata": [{ id: string; url: string; html?: string | null; htmlPath?: string | null; fresh?: boolean | null }, import("../../../apps/key-office/apps/key/src/renderer/library-api").Source];
  }
}
