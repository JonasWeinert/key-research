// Native OS services' window-bound half (plugins.md §2.11, docs/architecture/kernel-api.md).
// The kernel (crates/key-kernel/src/native.rs) decides every os.* call, audits it and turns an
// approved decision into an exact instruction: the open and save panels' filters and
// properties, the one kind of item a share sheet offers, the files a drag carries, a
// notification's text. Only the process that owns a window can draw over it, so this file
// draws those instructions and sends back what the person chose; it holds no logic of its
// own. Copies made only to be shared live in the kernel's folder and go when it says.
//
// `ElectronPresenter` draws; `RecordingPresenter` records instead (test mode). Under smoke and
// test runs a panel nobody stubbed answers "canceled" (a smoke may stub `dialog.*` itself).
import { app, dialog, Notification, ShareMenu, type BaseWindow, type BrowserWindow, type WebContents } from "electron";
import type { OsOpenDialog, OsSaveDialog } from "../shared/actions-os";
import type { Caller, OsDrag, OsInstruction, OsMail, OsNotification, OsOpenPanel, OsSavePanel, OsShare } from "../shared/kernel";
import type { KernelClient } from "./kernel/client";

export type PanelAnswer = { paths: string[] } | { path: string | null };

/** Draws exactly what the kernel approved. */
export interface OsPresenter {
  panel(window: BaseWindow | undefined, instruction: OsOpenPanel | OsSavePanel): Promise<PanelAnswer>;
  share(window: BaseWindow, instruction: OsShare): Promise<{ shown: boolean }>;
  drag(contents: WebContents, instruction: OsDrag): Promise<void>;
  /** Shows a notification; `ended` once it was clicked or went away. */
  notify(instruction: OsNotification, ended: (clicked: boolean) => void): void;
  withdraw(id: string): void;
}

const panelOptions = ({ kind: _kind, ...options }: OsOpenPanel | OsSavePanel) => options;

/** Electron's panel (or the one a smoke put in its place). */
async function drawPanel(window: BaseWindow | undefined, instruction: OsOpenPanel | OsSavePanel): Promise<PanelAnswer> {
  if (instruction.kind === "openPanel") {
    const options = panelOptions(instruction) as Electron.OpenDialogOptions;
    const result = window ? await dialog.showOpenDialog(window as BrowserWindow, options) : await dialog.showOpenDialog(options);
    return { paths: result.canceled ? [] : result.filePaths };
  }
  const options = panelOptions(instruction) as Electron.SaveDialogOptions;
  const result = window ? await dialog.showSaveDialog(window as BrowserWindow, options) : await dialog.showSaveDialog(options);
  return { path: result.canceled ? null : result.filePath || null };
}

const isTestRun = () => process.env.KEY_SKIP_ONBOARDING === "1" || process.env.KEY_TEST_MODE === "1" || Boolean(process.env.KEY_TEST);
export class ElectronPresenter implements OsPresenter {
  private readonly shown = new Map<string, Notification>();
  /** Electron's own panels, as they were at start: a smoke that replaced them wants its answer. */
  private readonly unstubbed = { open: dialog.showOpenDialog, save: dialog.showSaveDialog };
  constructor(private readonly log: (message: string) => void = () => {}) {}
  async panel(window: BaseWindow | undefined, instruction: OsOpenPanel | OsSavePanel): Promise<PanelAnswer> {
    const open = instruction.kind === "openPanel";
    if (isTestRun() && (open ? dialog.showOpenDialog === this.unstubbed.open : dialog.showSaveDialog === this.unstubbed.save)) {
      this.log(`auto-canceled ${open ? "an open" : "a save"} panel`);
      return open ? { paths: [] } : { path: null };
    }
    return drawPanel(window, instruction);
  }
  share(window: BaseWindow, instruction: OsShare): Promise<{ shown: boolean }> {
    if (process.platform !== "darwin") return Promise.resolve({ shown: false });
    return new Promise((resolve) => {
      new ShareMenu(instruction.item).popup({
        window: window as BrowserWindow,
        ...(instruction.x === undefined || instruction.y === undefined ? {} : { x: instruction.x, y: instruction.y }),
        callback: () => resolve({ shown: true }),
      });
    });
  }
  async drag(contents: WebContents, instruction: OsDrag): Promise<void> {
    const [file] = instruction.files;
    const icon = await app.getFileIcon(file, { size: "normal" });
    contents.startDrag({ file, files: instruction.files, icon });
  }
  notify(instruction: OsNotification, ended: (clicked: boolean) => void): void {
    if (!Notification.isSupported()) return ended(false);
    const notification = new Notification({ title: instruction.title, ...(instruction.subtitle ? { subtitle: instruction.subtitle } : {}), body: instruction.body ?? "", silent: instruction.silent });
    let done = false;
    const end = (clicked: boolean) => {
      if (done) return;
      done = true;
      this.shown.delete(instruction.id);
      ended(clicked);
    };
    notification.on("click", () => end(true));
    notification.on("close", () => end(false));
    this.shown.set(instruction.id, notification);
    notification.show();
  }
  withdraw(id: string): void {
    this.shown.get(id)?.close();
  }
}

/** What a recording presenter saw (test mode reads it as `__keyTest`). */
export interface Recorded {
  panels: (OsOpenPanel | OsSavePanel)[];
  shares: OsShare[];
  drags: string[][];
  notifications: OsNotification[];
  withdrawn: string[];
}

/** Records every instruction and acts on none: panels cancel (unless a smoke stubbed
 *  `dialog.*`: then its answer, as with ElectronPresenter), shares count as shown. */
export class RecordingPresenter implements OsPresenter {
  readonly recorded: Recorded = { panels: [], shares: [], drags: [], notifications: [], withdrawn: [] };
  private readonly ends = new Map<string, (clicked: boolean) => void>();
  /** Electron's own panels, as they were at start: a smoke that replaced them wants its answer
   *  (unit tests' electron has no `dialog`). */
  private readonly unstubbed = { open: dialog?.showOpenDialog, save: dialog?.showSaveDialog };
  constructor(private readonly on: { share?(instruction: OsShare): void; drag?(files: string[]): void } = {}) {}
  async panel(window: BaseWindow | undefined, instruction: OsOpenPanel | OsSavePanel): Promise<PanelAnswer> {
    this.recorded.panels.push(instruction);
    const open = instruction.kind === "openPanel";
    if (open ? dialog?.showOpenDialog !== this.unstubbed.open : dialog?.showSaveDialog !== this.unstubbed.save) return drawPanel(window, instruction);
    return open ? { paths: [] } : { path: null };
  }
  async share(_window: BaseWindow, instruction: OsShare) {
    this.recorded.shares.push(instruction);
    this.on.share?.(instruction);
    return { shown: true };
  }
  async drag(_contents: WebContents, instruction: OsDrag) {
    this.recorded.drags.push(instruction.files);
    this.on.drag?.(instruction.files);
  }
  notify(instruction: OsNotification, ended: (clicked: boolean) => void) {
    this.recorded.notifications.push(instruction);
    this.ends.set(instruction.id, ended);
  }
  withdraw(id: string) {
    this.recorded.withdrawn.push(id);
    this.ends.get(id)?.(false);
    this.ends.delete(id);
  }
  /** A test clicks a notification. */
  click(id: string) {
    this.ends.get(id)?.(true);
    this.ends.delete(id);
  }
}

/** Where a window-bound service draws. */
export interface OsTarget {
  window?: BaseWindow;
  contents?: WebContents;
  /** A notification was clicked. */
  clicked?: () => void;
}

const MAIN: Caller = { kind: "main" };

export class NativeServices {
  constructor(private readonly deps: { kernel: () => KernelClient; presenter: () => OsPresenter }) {}
  private get kernel() { return this.deps.kernel(); }

  /** Draws the instruction for an approved decision and answers what the kernel made of the result. */
  async present<T = Record<string, unknown>>(decision: number, request: object, target: OsTarget = {}): Promise<T> {
    const kernel = this.kernel;
    const presenter = this.deps.presenter();
    const { ticket, instruction } = await kernel.os.prepare(decision, request);
    let result: object = {};
    try {
      result = await this.draw(presenter, instruction, target, (clicked) => {
        void kernel.os.finish(ticket, { clicked }).catch(() => undefined);
        if (clicked) target.clicked?.();
      });
    } catch (error) {
      await kernel.os.finish(ticket, {}).catch(() => undefined);
      throw error;
    }
    // A notification's ticket stays open until it was clicked or went away.
    if (instruction.kind === "notification") return { id: instruction.id } as T;
    return kernel.os.finish<T>(ticket, result);
  }

  private async draw(presenter: OsPresenter, instruction: OsInstruction, target: OsTarget, ended: (clicked: boolean) => void): Promise<object> {
    switch (instruction.kind) {
      case "openPanel":
      case "savePanel":
        return presenter.panel(target.window, instruction);
      case "share":
        if (!target.window) throw Error("The share sheet needs a window");
        return presenter.share(target.window, instruction);
      case "drag":
        if (!target.contents) throw Error("A drag needs the view it starts in");
        await presenter.drag(target.contents, instruction);
        return {};
      case "notification":
        presenter.notify(instruction, ended);
        return {};
      case "withdraw":
        presenter.withdraw(instruction.id);
        return {};
    }
  }

  /** A call main makes for the person (`decision` when the kernel already approved it as an
   *  action): decided for `caller`, drawn, and its result recorded. */
  async run<T = Record<string, unknown>>(action: string, request: object, target: OsTarget = {}, decision?: number, caller: Caller = MAIN): Promise<T> {
    if (decision) return this.present<T>(decision, request, target);
    const kernel = this.kernel;
    const decided = await kernel.decide({ caller, action, params: request });
    if (decided.verdict !== "allow") throw Error(decided.verdict === "refuse" ? decided.message : "The person using Key has not approved this action");
    let outcome: "ok" | "error" = "error";
    try {
      const result = await this.present<T>(decided.id, request, target);
      outcome = "ok";
      return result;
    } finally {
      void kernel.complete(decided.id, outcome).catch(() => undefined);
    }
  }

  /** The open panel; the chosen paths, none when cancelled. */
  async open(window: BaseWindow | undefined, request: OsOpenDialog & { message?: string; allFiles?: boolean }, decision?: number): Promise<string[]> {
    return (await this.run<{ paths: string[] }>("os.dialog.open", request, { window }, decision)).paths;
  }
  /** The save panel; the path, or null when cancelled. */
  async save(window: BaseWindow | undefined, request: OsSaveDialog & { message?: string; buttonLabel?: string; allFiles?: boolean }, decision?: number): Promise<string | null> {
    return (await this.run<{ path: string | null }>("os.dialog.save", request, { window }, decision)).path;
  }
  /** Drags files out of a view, as Finder drags them. */
  drag(contents: WebContents, paths: string[], decision?: number, caller: Caller = MAIN): Promise<unknown> {
    return this.run("os.drag.start", { paths }, { contents }, decision, caller);
  }
  /** Posts a notification under Key's name; its id, for withdrawing it. */
  async notify(request: { title: string; subtitle?: string; body?: string; silent?: boolean }, clicked?: () => void, decision?: number): Promise<string> {
    return (await this.run<{ id: string }>("os.notification.post", request, { clicked }, decision)).id;
  }
  async withdraw(id: string, decision?: number): Promise<void> {
    await this.run("os.notification.withdraw", { id }, {}, decision).catch(() => undefined);
  }
  /** A message in the person's mail app, composed by the kernel. */
  async mail(request: OsMail, decision?: number): Promise<void> {
    const kernel = this.kernel;
    if (decision) return void (await kernel.os.mail(decision, request));
    const decided = await kernel.decide({ caller: MAIN, action: "os.mail.compose", params: request as Record<string, unknown> });
    if (decided.verdict !== "allow") throw Error(decided.verdict === "refuse" ? decided.message : "Not approved");
    let outcome: "ok" | "error" = "error";
    try { await kernel.os.mail(decided.id, request); outcome = "ok"; } finally { void kernel.complete(decided.id, outcome).catch(() => undefined); }
  }
}

let current: NativeServices | undefined;
/** Main's native services: set once at startup (index.ts) or by a test. */
export function useNativeServices(services: NativeServices | undefined): void { current = services; }
export function nativeServices(): NativeServices {
  if (!current) throw Error("Key's native services are not ready");
  return current;
}
