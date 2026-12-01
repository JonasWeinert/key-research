/** Item 13: typed contracts for files, terminals, media, import and citations. Each entry
 * mirrors a Rust spec in crates/key-actions; calls go through `libraryAction`. */
import type { Revision, TextWindow, Encoding } from "./files/file-controller";
import type { TerminalPoll } from "./files/terminal-controller";
import type { RunResult } from "./files/run-controller";
import type { RunPlanResult } from "./files/RunControl";
import type { TableData } from "./files/DelimitedTable";
import type { LinkedEntries, LinkedFile, LinkedFolder } from "./linked-files";
import type { ConflictProposal, MoveResult } from "./source-move";
import type { SourceEntry } from "./EntryTools";
import type { NoteCheckIssue } from "../../../../../../plugins/org.key.notes/ui/api";
export type { LibraryActionContract } from "./actions-library";

/** Zotero's import options (key-zotero ImportOptions). */
interface ZoteroOptions { dataDir?: string | null; collections?: string[] | null; collectionKeys?: string[] | null; itemKeys?: string[] | null; unlinkOutsideScope?: boolean | null; attachments?: boolean | null; notes?: boolean | null; annotations?: boolean | null; mirrorCollections?: boolean | null; writeBack?: boolean | null; writeBackAll?: boolean | null }

declare module "./actions-library" {
  interface LibraryActionContract {
    "library.file.text.read": [{ id: string; offset?: number | null; limit?: number | null; expected?: Revision | null }, TextWindow];
    "library.file.text.save": [{ id: string; text: string; encoding: Encoding; expected: Revision }, Revision];
    "library.file.table.read": [{ id: string; delimiter: "csv" | "tsv" }, TableData];
    "library.file.run.plan": [{ id: string; refresh?: boolean | null; environmentId?: string | null }, RunPlanResult];
    "library.file.run": [{ id: string; environmentId?: string | null }, RunResult];
    "library.file.environments": [{ folderId: string; dir?: string | null; refresh?: boolean | null }, { environments: { id: string; title: string }[]; refreshing: boolean }];
    "library.terminal.open": [{ folderId: string; dir?: string | null; cols?: number | null; rows?: number | null }, { session: number }];
    "library.terminal.input": [{ session: number; text: string }, null];
    "library.terminal.resize": [{ session: number; cols: number; rows: number }, null];
    "library.terminal.poll": [{ session: number }, TerminalPoll];
    "library.terminal.close": [{ session: number }, null];
    // 13b: linked folders, documents, workspace entries and the source move.
    "library.folder.list": [Record<string, never>, LinkedFolder[]];
    "library.folder.link": [{ path: string }, LinkedFolder];
    "library.folder.set": [{ id: string; tracked?: boolean | null; indexed?: boolean | null }, LinkedFolder];
    "library.folder.unlink": [{ id: string }, unknown];
    "library.folder.sync": [{ id: string; paths?: string[] | null }, Record<string, unknown>];
    "library.folder.entries": [{ folderId: string; dir?: string | null }, LinkedEntries];
    "library.file.get": [{ id: string }, LinkedFile | null];
    "library.file.at": [{ folderId: string; path: string }, LinkedFile];
    "library.file.read": [{ id: string }, { file: LinkedFile; text: string }];
    "library.file.write": [{ id: string; text: string; expectedMtime?: number | null }, LinkedFile];
    "library.file.prioritize": [{ id: string }, boolean];
    "library.file.openPdf": [{ id: string }, { id: string }];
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
    // 13d: media sources and web/media imports.
    "library.media.get": [{ id: string }, import("./media-types").MediaState];
    "library.media.save": [{ id: string; media: object }, { saved: true }];
    "library.media.annotations": [{ id: string; upserts: object[]; deleted: string[] }, { saved: true }];
    "library.media.parseCaptions": [{ text: string }, import("./media-types").Cue[]];
    "library.media.parseAnchor": [{ fragment: string }, import("./media-types").MediaAnchor];
    "library.media.link": [{ id: string; anchor: object }, string];
    "library.media.importFile": [{ path: string; title?: string | null; collectionId?: string | null }, import("./library-api").Source];
    "library.source.importUrl": [{ url: string; title?: string | null; collectionId?: string | null }, import("./library-api").Source];
    "library.web.clipImport": [{ url: string; html?: string | null; htmlPath?: string | null }, import("./library-api").Source];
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
    "library.autoExport.targets": [Record<string, never>, import("./BiblioSheets").AutoExportTarget[]];
    "library.autoExport.save": [{ target: object }, import("./BiblioSheets").AutoExportTarget];
    "library.autoExport.remove": [{ id: string }, boolean];
    "library.autoExport.run": [{ id?: string | null }, import("./BiblioSheets").AutoExportTarget[]];
    // 13f: citations.
    "library.cite.render": [import("./cite").RenderRequest & { links?: boolean | null }, import("./cite").Rendered];
    "library.cite.attribution": [{ id: string; page?: string | null; label?: string | null; style?: string | null; locale?: string | null }, import("./cite").Formatted];
    "library.cite.resolve": [{ url: string }, import("./citation-offer").CitationResolution];
    "library.cite.links": [{ citations: { items: import("./cite").CiteItem[] }[]; cslItems?: unknown[] | null }, string[]];
    "library.cite.items": [{ ids: string[] }, unknown[]];
    "library.cite.styles": [Record<string, never>, import("./cite").StyleList];
    "library.cite.installStyle": [{ xml?: string | null; url?: string | null }, import("./cite").StyleSummary];
    "library.cite.removeStyle": [{ id: string }, { removed: boolean }];
    "library.cite.check": [{ style?: string | null; locale?: string | null; citations?: unknown[] | null; bibliographyIds?: string[] | null }, { issues: NoteCheckIssue[] }];
    "library.cite.citedIn": [{ id: string }, { items: import("./LinkedFrom").CitedIn[] }];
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
    "library.import.files": [{ paths: string[]; collectionId?: string | null }, import("./library-api").Source[]];
    "library.source.attachFile": [{ id: string; path: string; keepPrevious?: boolean | null; carryFrom?: string | null }, unknown];
    "library.web.applyMetadata": [{ id: string; url: string; html?: string | null; htmlPath?: string | null; fresh?: boolean | null }, import("./library-api").Source];
  }
}
