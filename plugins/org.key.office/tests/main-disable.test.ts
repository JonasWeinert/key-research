// Turning org.key.office off and on in the main process (docs/architecture/plugin-packages.md,
// "Disabling"): its main half starts from what the app lends it (`org.key.shell.documents`) and
// provides `org.key.office.main` (the engine, its actions, documents' files, slide shows); turned
// off, the seam goes, the slide shows' IPC handlers go and the engine is ended for good; turned on,
// a new main half takes the same place. Without the app's services it does not start.
import { afterEach, expect, it, vi } from "vitest";

const { handlers, listeners, electron } = vi.hoisted(() => {
  const handlers = new Set<string>();
  const listeners = new Set<string>();
  const electron = {
    app: { getPath: () => "/tmp", on: () => undefined, off: () => undefined, isPackaged: false },
    dialog: { showErrorBox: () => undefined, showMessageBox: async () => ({ response: 0 }) },
    BrowserWindow: class {},
    screen: { getAllDisplays: () => [], getPrimaryDisplay: () => ({}) },
    ipcMain: {
      handle: (channel: string) => void handlers.add(channel),
      removeHandler: (channel: string) => void handlers.delete(channel),
      on: (channel: string) => void listeners.add(channel),
      removeListener: (channel: string) => void listeners.delete(channel),
      removeAllListeners: (channel: string) => void listeners.delete(channel),
    },
  };
  return { handlers, listeners, electron };
});
// The app's files ask for the app's electron by its path (this folder has no node_modules).
vi.mock("electron", () => electron);
vi.mock("../../../apps/key-office/node_modules/electron/index.js", () => electron);
const { MainPlugins } = await import("../../../apps/key-office/apps/key/src/main/app-plugins");
const { default: office, startOffice, stopOffice } = await import("../main/plugin");
const { OFFICE_APP_SEAM, OFFICE_MAIN_SEAM } = await import("../main/api");
type OfficeAppServices = import("../main/api").OfficeAppServices;
type OfficeMain = import("../main/api").OfficeMain;

const app: OfficeAppServices = {
  executable: "/nonexistent/key-office-host",
  recoveryDir: "/tmp/key-office-recovery-test",
  userDictionary: "/tmp/key-office-dictionary-test.txt",
  spellingEnv: () => ({}),
  onProof: () => {},
  onStart: () => {},
  onOpened: () => {},
  library: async () => undefined as never,
  documents: {
    documentsFolder: async () => "/tmp",
    fileId: async () => undefined,
    sourceOf: async () => undefined,
    sourceSaved: () => {},
    fileMoved: async () => {},
  },
  tabs: {
    view: () => undefined,
    views: () => [],
    add: () => {},
    focus: () => {},
    ownerOf: () => undefined,
    focused: () => ({}),
    active: () => undefined,
    browserWindow: () => ({}) as never,
    workspaceOf: () => undefined,
    emitTo: () => {},
    tabsChanged: () => {},
    operationError: () => {},
    withPlacement: async (_p, open) => void (await open()),
  },
  shows: { load: async () => {}, webPreferences: {}, ended: () => {} },
};
const SHOW_CHANNELS = ["key:show-end", "key:show-init", "key:show-swap"];
// The editors' port and the office actions are Office's while it is on.
// R21: the deck rich-comment records (main/comment-records.ts).
const DOCUMENT_CHANNELS = ["key:docx-available", "key:office-action", "key:office-actions", "key:office-comment-records"];
// The plugin's data folder: Key Cite's installs keep their state beside it (nothing is written at start).
const context = () => ({ ipc: electron.ipcMain, directory: "/nonexistent/key-test/plugins/org.key.office" }) as never;

afterEach(() => {
  handlers.clear();
  listeners.clear();
});

it("starts over the app's services and stops for good", async () => {
  const started = await startOffice(app);
  expect(started.host.available()).toBe(false);
  expect([...handlers].sort()).toEqual(SHOW_CHANNELS);
  // Without a built engine its actions say so (main lists none then).
  await expect(started.actions.list()).rejects.toThrow("not built");
  await stopOffice(started);
  expect([...handlers, ...listeners]).toEqual([]);
  expect(started.host.running()).toBe(false);
});

it("turned off, its seam and handlers go; on again, a new main half takes their place", async () => {
  const plugins = new MainPlugins([office]);
  plugins.provideHost(OFFICE_APP_SEAM, app);
  await plugins.activate(context);
  const first = plugins.service<OfficeMain>(OFFICE_MAIN_SEAM);
  expect(first).toBeDefined();
  expect(plugins.isActive("org.key.office")).toBe(true);
  expect([...handlers].sort()).toEqual([...DOCUMENT_CHANNELS, ...SHOW_CHANNELS]);
  expect([...listeners].sort()).toEqual(["key:docx-connect", "key:show-send"]);
  // The File menu's entries, the shell's tab actions for documents and their Save and closing.
  expect(plugins.menuItems("file.open").map((i) => i.label)).toEqual(["New Document", "New Presentation", "Open Document…"]);
  expect(plugins.menuItems("file.share").map((i) => i.label)).toEqual(["Print Document…", "Print Presentation", "Export Document", "Export Presentation"]);
  for (const action of ["open-document", "choose-document", "save-document", "autosave-document", "document-recovery", "print-document", "start-show", "share-office-export", "export-document"]) expect(plugins.tabAction(action), action).toBeDefined();
  expect(plugins.contentHandler("document")?.save).toBeDefined();
  expect(plugins.contentHandler("document")?.canClose).toBeDefined();
  let rebuilt = 0;
  plugins.onMenuChange(() => rebuilt++);

  await plugins.stateChanged({ id: "org.key.office", state: "disabled" });
  expect(plugins.menuItems("file.open")).toEqual([]);
  expect(plugins.menuItems("file.share")).toEqual([]);
  expect(plugins.tabAction("open-document")).toBeUndefined();
  expect(plugins.contentHandler("document")).toBeUndefined();
  expect(rebuilt).toBeGreaterThan(0);
  expect(plugins.service(OFFICE_MAIN_SEAM)).toBeUndefined();
  expect(plugins.isActive("org.key.office")).toBe(false);
  expect([...handlers, ...listeners]).toEqual([]);
  // The app's own seam stays for the next start.
  expect(plugins.service(OFFICE_APP_SEAM)).toBe(app);

  await plugins.stateChanged({ id: "org.key.office", state: "enabled" });
  const again = plugins.service<OfficeMain>(OFFICE_MAIN_SEAM);
  expect(again).toBeDefined();
  expect(again).not.toBe(first);
  expect([...handlers].sort()).toEqual([...DOCUMENT_CHANNELS, ...SHOW_CHANNELS]);
  expect(plugins.menuItems("file.open")).toHaveLength(3);
  await plugins.stop();
});

it("does not start without the app's document services", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const plugins = new MainPlugins([office]);
  await plugins.activate(context);
  expect(plugins.isActive("org.key.office")).toBe(false);
  expect(plugins.service(OFFICE_MAIN_SEAM)).toBeUndefined();
  expect(warn).toHaveBeenCalledWith("org.key.office could not start:", expect.any(Error));
  warn.mockRestore();
});
