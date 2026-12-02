// Presenting a deck (Slide Show › From Beginning / From Current Slide / Rehearse Timings, the
// deck's own F5 and ⌘↩): the show window full screen on the display Key's window is not on (the
// projector), and the presenter view on Key's display: the slide now and the next one, the
// notes, a timer and clock, the slides, black and white screens, the laser pointer. With one
// display there is only the show (as in PowerPoint), unless the presenter view is asked for.
//
// The audience window owns the show (DeckCraft's rule, ui-egui/src/presenter.rs): it runs it in
// key-office-host (`show.*`, or slide by slide where the host has no show yet), draws it and
// tells the presenter view where it is; the presenter view only sends commands. Both are Key's
// renderer at `index.html#view/show` (ui/show) with a port of their own to the host; the main
// process passes their messages on and ends the show. Ending puts the deck at the slide the show
// ended on; a rehearsal offers to keep each slide's time as its timing. In test mode the windows
// are never on screen (main/test-mode.ts) and a rehearsal's timings are kept without asking.
import { BrowserWindow, dialog, ipcMain, screen, type Display, type WebContents } from "electron";
import { testMode, testWindowOptions } from "../../../apps/key-office/apps/key/src/main/test-mode";

/** The renderer page a show's windows load: Office's `show` view in a window of its own
 *  (`index.html#view/show`, ContributedPage in contributions/views.tsx). */
export const SHOW_PAGE = "view/show";

export interface ShowRequest {
  /** Key's window the deck is in. */
  owner: BrowserWindow;
  viewId: string;
  doc: number;
  /** The slide to start at (an index). */
  from: number;
  title: string;
  rehearse?: boolean;
  /** The presenter view even with one display (true) or never (false); else with two displays. */
  presenter?: boolean;
}

type Role = "audience" | "presenter";
/** What the audience window says when the show ends. */
export interface ShowResult {
  /** The slide it ended on. */
  slide?: number;
  /** A rehearsal: how long each slide was shown, in ms, by slide index. */
  timings?: { index: number; ms: number }[];
}

interface Show {
  id: number;
  request: ShowRequest;
  audience: BrowserWindow;
  presenter?: BrowserWindow;
  /** The audience on Key's display and the presenter view on the other. */
  swapped: boolean;
  ending: boolean;
}

export interface SlideShowOptions {
  /** Loads Key's renderer at `#hash` into a window. */
  load(window: BrowserWindow, hash: string): Promise<void>;
  webPreferences: Electron.WebPreferences;
  /** Applies a rehearsal's timings to the deck (one undo step) and tells its tab. */
  keepTimings(doc: number, timings: { index: number; ms: number }[]): Promise<void>;
  /** The show of the deck in `viewId` ended at `slide`. */
  ended(request: ShowRequest, result: ShowResult): void;
}

export class SlideShows {
  private shows = new Map<number, Show>();
  private nextId = 1;

  constructor(private readonly o: SlideShowOptions) {
    ipcMain.handle("key:show-init", (event) => {
      const found = this.byContents(event.sender);
      if (!found) return null;
      const { show, role } = found;
      const r = show.request;
      return { id: show.id, role, doc: r.doc, from: r.from, title: r.title, rehearse: !!r.rehearse, presenter: !!show.presenter, testMode };
    });
    // A message from one of a show's windows goes to its others.
    ipcMain.on("key:show-send", (event, message) => {
      const found = this.byContents(event.sender);
      if (!found) return;
      for (const w of this.windows(found.show)) if (w.webContents !== event.sender && !w.isDestroyed()) w.webContents.send("show-message", message);
    });
    ipcMain.handle("key:show-end", (event, result) => {
      const found = this.byContents(event.sender);
      if (found) return this.end(found.show, (result ?? {}) as ShowResult);
    });
    ipcMain.handle("key:show-swap", (event) => {
      const found = this.byContents(event.sender);
      if (found) this.swap(found.show);
    });
  }

  /** Office turned off: every show ends and its handlers go (a new SlideShows takes them over
   *  when it is on again). */
  async dispose(): Promise<void> {
    for (const show of [...this.shows.values()]) await this.end(show, {});
    for (const channel of ["key:show-init", "key:show-end", "key:show-swap"]) ipcMain.removeHandler(channel);
    ipcMain.removeAllListeners("key:show-send");
  }

  /** The shows running (the smokes read them). */
  list(): { id: number; doc: number; viewId: string; presenter: boolean }[] {
    return [...this.shows.values()].map((s) => ({ id: s.id, doc: s.request.doc, viewId: s.request.viewId, presenter: !!s.presenter }));
  }

  /** Starts a show (one at a time: another running one ends first). */
  async start(request: ShowRequest): Promise<number> {
    for (const show of [...this.shows.values()]) await this.end(show, {});
    const id = this.nextId++;
    const { audience: onto, presenter: beside } = this.displays(request.owner, false);
    const wantPresenter = request.presenter ?? !!beside;
    const audience = this.window(onto, `${request.title} — Slide Show`, "#000000");
    const presenter = wantPresenter ? this.window(beside ?? onto, `${request.title} — Presenter View`, "#1c1c1e") : undefined;
    const show: Show = { id, request, audience, presenter, swapped: false, ending: false };
    this.shows.set(id, show);
    // Closing the show window (or Key's) ends the show; the presenter view going ends it too.
    audience.on("closed", () => void this.end(show, {}));
    presenter?.on("closed", () => void this.end(show, {}));
    const ownerGone = () => void this.end(show, {});
    request.owner.once("closed", ownerGone);
    await Promise.all([this.o.load(audience, SHOW_PAGE), presenter && this.o.load(presenter, SHOW_PAGE)]);
    if (!this.shows.has(id)) return id;
    // The presenter's screen first, so the audience's window is the one in front on its display.
    if (presenter) this.present(presenter, !!beside);
    this.present(audience, true);
    audience.focus();
    return id;
  }

  /** Ends a show: its windows close, the deck goes to the slide it ended on, a rehearsal asks to
   *  keep its timings. */
  async end(show: Show, result: ShowResult): Promise<void> {
    if (show.ending || !this.shows.has(show.id)) return;
    show.ending = true;
    this.shows.delete(show.id);
    for (const w of this.windows(show)) if (!w.isDestroyed()) w.destroy();
    const r = show.request;
    if (r.rehearse && result.timings?.length) {
      const total = result.timings.reduce((sum, t) => sum + t.ms, 0);
      const keep =
        testMode ||
        r.owner.isDestroyed() ||
        (
          await dialog.showMessageBox(r.owner, {
            type: "question",
            message: `The slide show took ${clock(total)}. Keep the new slide timings?`,
            detail: "Each slide then moves on by itself after the time it was shown, when the show uses timings.",
            buttons: ["Keep Timings", "Don't Keep"],
            defaultId: 0,
            cancelId: 1,
          })
        ).response === 0;
      if (keep) await this.o.keepTimings(r.doc, result.timings).catch(() => undefined);
    }
    if (!r.owner.isDestroyed()) {
      this.o.ended(r, result);
      r.owner.focus();
    }
  }

  /** Swaps the show and the presenter view between the two displays. */
  private swap(show: Show): void {
    if (!show.presenter) return;
    show.swapped = !show.swapped;
    const { audience, presenter } = this.displays(show.request.owner, show.swapped);
    if (!presenter) return;
    for (const [w, d] of [
      [show.audience, audience],
      [show.presenter, presenter],
    ] as const) {
      if (w.isDestroyed()) continue;
      if (process.platform === "darwin" && !testMode) w.setSimpleFullScreen(false);
      w.setBounds(d.bounds);
      this.present(w, true);
    }
  }

  /** The audience's display (the one Key's window is not on, else Key's) and the presenter's. */
  private displays(owner: BrowserWindow, swapped: boolean): { audience: Display; presenter?: Display } {
    const all = screen.getAllDisplays();
    const mine = owner.isDestroyed() ? screen.getPrimaryDisplay() : screen.getDisplayMatching(owner.getBounds());
    const other = all.find((d) => d.id !== mine.id);
    if (!other) return { audience: mine };
    return swapped ? { audience: mine, presenter: other } : { audience: other, presenter: mine };
  }

  private window(display: Display, title: string, background: string): BrowserWindow {
    const b = display.bounds;
    return new BrowserWindow({
      x: b.x,
      y: b.y,
      width: b.width,
      height: b.height,
      title,
      frame: false,
      show: false,
      backgroundColor: background,
      fullscreenable: true,
      autoHideMenuBar: true,
      ...testWindowOptions,
      // The show keeps its pace when another app is in front.
      webPreferences: { ...this.o.webPreferences, backgroundThrottling: false },
    });
  }

  /** Shows a show window over its whole display (macOS: in place, without a Space of its own,
   *  so the show and the presenter view stay on their displays). */
  private present(w: BrowserWindow, full: boolean): void {
    if (w.isDestroyed()) return;
    if (full) {
      if (process.platform === "darwin" && !testMode) w.setSimpleFullScreen(true);
      else w.setFullScreen(true);
    }
    w.show();
  }

  private windows(show: Show): BrowserWindow[] {
    return [show.audience, ...(show.presenter ? [show.presenter] : [])];
  }

  private byContents(contents: WebContents): { show: Show; role: Role } | undefined {
    for (const show of this.shows.values()) {
      if (!show.audience.isDestroyed() && show.audience.webContents === contents) return { show, role: "audience" };
      if (show.presenter && !show.presenter.isDestroyed() && show.presenter.webContents === contents) return { show, role: "presenter" };
    }
    return undefined;
  }
}

/** "12:05" or "1:02:05". */
function clock(ms: number): string {
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}
