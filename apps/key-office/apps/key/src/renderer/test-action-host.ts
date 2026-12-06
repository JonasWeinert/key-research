// Test-only: one fake host answers both a view's legacy `invoke` calls and its typed
// `bridge().action` calls. Each action reaches the legacy command it adapts with the same
// arguments, minus workspaceId. Unless B1_LEGACY is set, the migrated legacy commands are
// refused, so a passing run cannot hide a legacy fallback. With B1_LEGACY set, the same
// tests run on the original controls (the "before" run of a migration).
import type { Invoke } from "./library-api";
import { uiVerbRequest } from "../shared/actions-ui-verbs";

export const strictActions = !process.env.B1_LEGACY;

/** The window id preload reports to a shell's views in these tests. */
export const TEST_WINDOW_ID = 7;
const placementOf = (placement?: { mode: string; fromViewId: string }) => placement ? { placement: placement.mode, fromViewId: placement.fromViewId } : {};
/** A typed ui.* request in its legacy tab verb's terms: what main's shared implementation receives. */
export function legacyShellVerb(name: string, params: Record<string, unknown>): [string, Record<string, unknown>] {
  const { windowId, ...p } = params;
  if (windowId !== TEST_WINDOW_ID) throw Error(`${name} must name this window`);
  switch (name) {
    case "ui.tab.open": {
      const { target, placement, workspaceId } = p as { target: Record<string, unknown>; placement?: { mode: string; fromViewId: string }; workspaceId?: string };
      if (target.section === "source" && (target.read !== undefined || target.pdf !== undefined)) { const { section: _section, ...source } = target; return ["open-source-page", { ...(workspaceId ? { workspaceId } : {}), ...source, ...placementOf(placement) }]; }
      return ["open-content", { ...target, ...(workspaceId ? { workspaceId } : {}), ...placementOf(placement) }];
    }
    case "ui.pane.setTitle": return ["content-title", p];
    case "ui.overlay.open": return ["global-overlay-open", { id: p.overlayId }];
    case "ui.overlay.close": return ["global-overlay-close", { id: p.overlayId }];
    case "ui.window.focus": return [p.target === "shell" ? "focus-shell" : "focus-content", {}];
    case "ui.pane.show": return ["focus", p];
    case "ui.workspace.switch": return ["switch-workspace", { workspaceId: p.workspaceId, newWindow: p.newWindow === true }];
    case "ui.capture.open": return ["quick-capture", {}];
    case "ui.tabSwitcher": return ["tab-switcher", p];
    case "ui.tab.split": { const { direction: _direction, ...rest } = p; return ["split-right", rest]; }
    case "ui.home.open": return ["open-home", {}];
    case "ui.record.openFile": return ["open-record-file", { recordId: p.recordId, workspaceId: p.workspaceId }];
    case "ui.note.takeAppends": return ["take-note-appends", p];
    case "ui.pane.state": return ["content-state", p];
    case "ui.pane.saved": return ["content-saved", p];
    case "ui.search.open": return ["search-open", p];
    case "ui.search.preview": return ["preview-result", p];
    case "ui.reader.focus": return ["reader-focus", p];
    default: {
      const verb = uiVerbRequest(name, p);
      if (!verb) throw Error(`Unexpected UI action ${name}`);
      return [verb.verb, verb.payload];
    }
  }
}
/** A typed dialog or other-app ui.* request as its legacy preload call (method and arguments),
 *  and the legacy answer wrapped as the action's result. Undefined for the shell's tab verbs. */
export function legacyBridgeCall(name: string, params: Record<string, unknown>): { method: string; args: unknown[]; result: (reply: unknown) => unknown } | undefined {
  const { windowId, ...p } = params;
  const call = (method: string, args: unknown[], result: (reply: unknown) => unknown = () => null) => {
    if (windowId !== TEST_WINDOW_ID) throw Error(`${name} must name this window`);
    return { method, args, result };
  };
  switch (name) {
    case "os.dialog.save": return call("choosePath", [legacyPathRequest("save", p)], (path) => ({ path: path ?? null }));
    case "os.dialog.open":
      if (p.multiple) return call("choosePaths", [defined({ title: p.title, allowFolders: p.folders === true ? true : undefined })], (paths) => ({ paths: paths ?? [] }));
      return call("choosePath", [legacyPathRequest(p.folders === "only" ? "folder" : "open", p)], (path) => ({ paths: path ? [path] : [] }));
    case "ui.zotero.plugin": return call("zoteroPlugin", p.op === undefined ? [] : [p.op], (plugin) => ({ plugin: plugin ?? null }));
    case "os.file.openWith": return call("fileOpenIn", p.app === undefined ? [p.path] : [p.path, p.app], (menu) => ({ menu: menu ?? null }));
    case "os.file.open": return call("openPath", [p.path]);
    case "os.file.reveal": return call("revealPath", [p.path]);
    default: return undefined;
  }
}
const defined = (value: Record<string, unknown>) => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined));
/** An os.dialog request as the preload's older one-path request (choosePath). */
function legacyPathRequest(mode: "open" | "save" | "folder", p: Record<string, unknown>) {
  const [kind] = (p.kinds as { name?: string; extensions: string[] }[] | undefined) ?? [];
  return defined({ mode, title: p.title, defaultPath: p.defaultPath, extensions: kind?.extensions, filterName: kind && kind.name !== "Bibliography" ? kind.name : undefined, allowFolders: p.folders === true ? true : undefined });
}
/** A verb action's result made from its verb's legacy reply (the reply itself when it answers the window). */
export function verbResult(name: string, reply: unknown): unknown {
  const verb = uiVerbRequest(name, {});
  const result = verb?.reply(reply);
  return result === undefined ? reply : result;
}
/** Answers a typed dialog/other-app call through the fixture's legacy preload mock. */
export async function viaBridge<T>(key: Record<string, unknown>, name: string, params: Record<string, unknown>): Promise<T | undefined> {
  const legacy = legacyBridgeCall(name, params);
  if (!legacy) return undefined;
  const method = key[legacy.method] as ((...args: unknown[]) => unknown) | undefined;
  if (typeof method !== "function") throw Error(`The fixture has no ${legacy.method}`);
  return legacy.result(await method(...legacy.args)) as T;
}
/** Answers a typed ui.* call through a fixture's legacy tabAction mock, as main's shared verb does. */
export async function viaTabAction<T>(tabAction: (verb: string, payload: Record<string, unknown>) => unknown, name: string, params: Record<string, unknown>): Promise<T> {
  const [verb, payload] = legacyShellVerb(name, params);
  const reply = await tabAction(verb, payload);
  return (name === "ui.note.takeAppends" ? { appends: reply ?? [] } : verbResult(name, reply)) as T;
}

export interface ActionHost {
  invoke: Invoke;
  action: <T>(name: string, params: Record<string, unknown>) => Promise<T>;
  install(extra?: Record<string, unknown>): void;
}

/** `routes` names each action's legacy command; `answer` is the fake host. */
export function actionHost(answer: Invoke, routes: Record<string, string>): ActionHost {
  const migrated = new Set(Object.values(routes));
  const invoke: Invoke = ((command: string, args?: Record<string, unknown>, workspaceId?: string, ...rest: unknown[]) => {
    if (strictActions && migrated.has(command)) return Promise.reject(Error(`Legacy call ${command}`));
    return (answer as (...a: unknown[]) => Promise<unknown>)(command, args, workspaceId, ...rest);
  }) as Invoke;
  const action = async <T,>(name: string, params: Record<string, unknown>): Promise<T> => {
    // Shell verbs reach the fixture's tabAction in their legacy terms (main's shared implementation).
    const key = (window as unknown as { key?: Record<string, unknown> & { tabAction?: (verb: string, payload: Record<string, unknown>) => unknown } }).key ?? {};
    if (legacyBridgeCall(name, params)) return viaBridge<T>(key, name, params) as Promise<T>;
    if ((name.startsWith("ui.") || name.startsWith("os.")) && key.tabAction) return viaTabAction<T>(key.tabAction, name, params);
    const command = routes[name];
    if (!command) throw Error(`Unexpected action ${name}`);
    const { workspaceId, ...args } = params;
    if (typeof workspaceId !== "string" || !workspaceId) throw Error(`${name} needs an explicit workspaceId`);
    // As crates/key-actions/src/cite.rs: public links name the action's workspace in the
    // handler's own arguments; rendering adds them only when asked.
    if (name === "library.cite.render") { const links = args.links; delete args.links; if (links === true) args.workspaceId = workspaceId; }
    if (name === "library.cite.resolve" || name === "library.cite.links") args.workspaceId = workspaceId;
    return answer<T>(command, args, workspaceId);
  };
  return {
    invoke,
    action,
    install(extra = {}) {
      // Node-environment tests have no window; the bridge reads window.key.
      const global = globalThis as unknown as { window?: unknown };
      global.window ??= globalThis;
      const current = (window as unknown as { key?: Record<string, unknown> }).key ?? {};
      (window as unknown as { key: unknown }).key = { on: () => () => {}, actionWindowId: () => TEST_WINDOW_ID, ...current, ...extra, invoke, action };
    },
  };
}

/** Install a typed host over `answer` and return the legacy invoke a view still receives. */
export function typedHost(answer: unknown, routes: Record<string, string>): Invoke {
  const host = actionHost(answer as Invoke, routes); host.install(); return host.invoke;
}

export const FILE_ROUTES: Record<string, string> = {
  "library.file.text.read": "file_text_read", "library.file.text.save": "file_text_save", "library.file.table.read": "file_table_read",
  "library.file.run.plan": "file_run_plan", "library.file.run": "file_run", "library.file.environments": "file_environments",
  "library.terminal.open": "file_terminal_open", "library.terminal.input": "file_terminal_input", "library.terminal.resize": "file_terminal_resize",
  "library.terminal.poll": "file_terminal_poll", "library.terminal.close": "file_terminal_close",
};

export const FOLDER_ROUTES: Record<string, string> = {
  "library.folder.list": "store_linked_folders", "library.folder.link": "store_linked_link", "library.folder.set": "store_linked_set",
  "library.folder.unlink": "store_linked_unlink", "library.folder.sync": "store_linked_sync", "library.folder.entries": "store_linked_entries",
  "library.file.get": "store_linked_file", "library.file.at": "store_linked_file_at", "library.file.read": "store_linked_read",
  "library.file.write": "store_linked_write", "library.file.prioritize": "store_linked_priority", "library.file.openPdf": "store_linked_open_pdf",
  "library.document.get": "store_document_get", "library.document.file": "store_document_file", "library.document.moved": "store_document_moved", "library.document.source": "store_document_source",
  "library.documents.folder": "store_documents_folder", "library.source.ingest": "source_ingest", "library.source.origins": "source_origins",
  "library.source.conflicts": "source_conflicts", "library.source.conflictCounts": "source_conflict_counts", "library.source.resolveConflicts": "source_conflicts_resolve",
  "library.entries.list": "workspace_entries", "library.entries.get": "workspace_entry", "library.entries.save": "workspace_save_entry",
  "library.projectFolders.link": "workspace_link_folder", "library.projectFolders.list": "workspace_linked_folders", "library.projectFolders.scan": "workspace_scan_linked_folder",
  "library.workspace.registerFile": "workspace_register_file",
};

/** Every item 13 route, for tests whose views reach several areas. */
export const ITEM13_ROUTES: Record<string, string> = { ...FILE_ROUTES, ...FOLDER_ROUTES };

export const EXPORT_ROUTES: Record<string, string> = {
  "library.fileNames.rules": "store_file_naming", "library.fileNames.saveRules": "store_file_naming", "library.fileNames.preview": "store_file_naming_preview",
  "library.fileNames.renamePlan": "store_file_rename_plan", "library.fileNames.renameApply": "store_file_rename_apply",
  "library.fileNames.readablePaths": "store_file_readable_paths", "library.fileNames.readableNames": "store_file_readable_names",
  "library.fileMirror.get": "store_file_mirror_config", "library.fileMirror.configure": "store_file_mirror", "library.fileMirror.run": "store_file_mirror_run",
  "library.export.markdown.config": "store_md_export_config", "library.export.markdown.configure": "store_md_export_config",
  "library.export.markdown.preview": "store_md_export_preview", "library.export.markdown.run": "store_md_export_run",
  "library.export.markdown.render": "store_md_export_render", "library.export.markdown.status": "store_md_export_status",
  "library.export.markdown.restore": "store_md_export_restore", "history.undo": "store_undo", "library.collection.list": "store_collections",
};
Object.assign(ITEM13_ROUTES, EXPORT_ROUTES);

export const MEDIA_ROUTES: Record<string, string> = {
  "library.media.get": "store_media_get", "library.media.save": "store_media_save", "library.media.annotations": "store_media_annotations",
  "library.media.parseCaptions": "store_media_captions_parse", "library.media.parseAnchor": "store_media_anchor_parse", "library.media.link": "store_media_link",
  "library.media.importFile": "store_media_import_file", "library.source.importUrl": "store_source_import_url", "library.web.clipImport": "store_web_clip_import",
  "library.web.metadata": "store_web_meta_extract", "library.web.applyMetadata": "store_web_meta_apply",
};
Object.assign(ITEM13_ROUTES, MEDIA_ROUTES);

export const BIBLIO_ROUTES: Record<string, string> = {
  "library.bibliography.preview": "store_biblio_preview", "library.bibliography.import": "store_biblio_import", "library.bibliography.progress": "store_biblio_progress",
  "library.bibliography.history": "store_biblio_history", "library.bibliography.undo": "store_biblio_undo", "library.bibliography.export": "store_biblio_export",
  "library.bibliography.copy": "store_biblio_copy", "library.bibliography.upsert": "store_biblio_upsert", "library.citationKey.get": "store_citation_key",
  "library.citationKey.set": "store_citation_key_set", "library.citationKey.pin": "store_citation_key_pin", "library.citationKey.regenerate": "store_citation_key_regenerate",
  "library.citationKey.pattern": "store_citation_key_pattern", "library.citationKey.setPattern": "store_citation_key_pattern", "library.citationKey.preview": "store_citation_key_preview",
  "library.autoExport.targets": "store_autoexport_targets", "library.autoExport.save": "store_autoexport_save", "library.autoExport.remove": "store_autoexport_remove",
  "library.autoExport.run": "store_autoexport_run",
};
Object.assign(ITEM13_ROUTES, BIBLIO_ROUTES);

export const CITE_ROUTES: Record<string, string> = {
  "library.cite.render": "store_cite_render", "library.cite.attribution": "store_cite_attribution", "library.cite.resolve": "store_cite_resolve",
  "library.cite.links": "store_cite_links", "library.cite.items": "store_cite_items", "library.cite.styles": "store_cite_styles",
  "library.cite.installStyle": "store_cite_style_install", "library.cite.removeStyle": "store_cite_style_remove", "library.cite.check": "store_cite_check",
  "library.cite.citedIn": "store_cited_in", "library.reading.get": "store_reading", "library.reading.set": "store_set_reading_status",
  "library.source.list": "store_sources",
};
Object.assign(ITEM13_ROUTES, CITE_ROUTES);

export const MANAGER_ROUTES: Record<string, string> = {
  "library.zotero.preview": "store_zotero_preview", "library.zotero.items": "store_zotero_items", "library.zotero.import": "store_import_zotero",
  "library.zotero.location": "store_zotero_location", "library.zotero.status": "store_zotero_status", "library.zotero.progress": "store_zotero_progress",
  "library.zotero.sync": "store_zotero_sync", "library.zotero.probe": "store_zotero_plugin_probe", "library.zotero.configure": "store_zotero_plugin_configure",
  "library.zotero.pluginSync": "store_zotero_plugin_sync", "library.zotero.pluginStatus": "store_zotero_plugin_status",
  "library.zotero.webApi.probe": "store_zotero_web_probe", "library.zotero.webApi.configure": "store_zotero_web_configure", "library.zotero.webApi.status": "store_zotero_web_status",
  "library.zotero.route": "store_zotero_route", "library.zotero.resolveConflicts": "store_zotero_resolve",
  "library.endnote.libraries": "store_endnote_libraries", "library.endnote.preview": "store_endnote_preview", "library.endnote.import": "store_endnote_import",
  "library.endnote.configure": "store_endnote_configure", "library.endnote.status": "store_endnote_status", "library.endnote.progress": "store_endnote_progress",
  "library.endnote.sync": "store_endnote_sync", "library.bibFile.list": "store_bib_links", "library.bibFile.link": "store_bib_link",
  "library.bibFile.update": "store_bib_link_update", "library.bibFile.unlink": "store_bib_unlink", "library.bibFile.sync": "store_bib_sync",
  "library.import.files": "store_import_files", "library.source.attachFile": "store_attach_file",
};
Object.assign(ITEM13_ROUTES, MANAGER_ROUTES);

/** Item 12: the selection inbox, search everywhere and the scholarly lookup. */
export const INBOX_ROUTES: Record<string, string> = {
  "library.inbox.state": "inbox_state", "library.inbox.save": "inbox_save", "library.inbox.overview": "inbox_selection_overview",
  "library.inbox.add": "inbox_add", "library.inbox.addUndo": "inbox_add_undo", "library.inbox.works": "inbox_works",
  "library.find": "store_find", "library.scholarly.lookup": "scholarly_lookup_resource",
};
Object.assign(ITEM13_ROUTES, INBOX_ROUTES);
