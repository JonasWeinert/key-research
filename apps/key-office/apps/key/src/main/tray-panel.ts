// The menu bar panel (macOS, option B of docs/design/launcher-options): a small window under Key's
// icon with one field. Typing finds sources in every library (`library.find.all`, titles only);
// each row copies its in-text citation or its reference (`library.cite.render`, written as the
// shell writes citations: plain text, RTF, and HTML carrying the live-citation payload of
// renderer/cite-clipboard.ts) or opens it in its workspace's window. A pasted DOI or link is added
// to the chosen workspace without a window (main/add-identifier.ts); other text becomes a note.
// With the field empty it shows what Key does now (the kernel's scheduler activity), what needs
// the person (Key Cite waiting for its app to restart, new retraction notices in open
// libraries), the last-used workspace's newest sources and the connected apps.
// It also drives the icon's state (main/tray.ts): working while background work runs, a dot while
// something needs the person that the panel has not shown yet. Everything here is read from data
// Key has; a row without data is left out.
import { BrowserWindow, clipboard, ipcMain, screen, type WebPreferences } from "electron";
import type { ActivityRow, SchedulerActivity } from "../shared/scheduler";
import { citeClipboard, type CitePayload } from "../renderer/cite-clipboard";
import type { AddOutcome } from "./add-identifier";
import type { TrayState } from "./tray";

type Bounds = { x: number; y: number; width: number; height: number };

export interface TrayPanelHost {
  /** A catalogue action, as main runs them. */
  run<T = unknown>(name: string, params: Record<string, unknown>): Promise<T>;
  workspaces(): Promise<{ id: string; name: string }[]>;
  /** The workspace used last (the front window's, else the most recent). */
  lastWorkspace(): string | undefined;
  /** Whether a workspace's host runs now (the panel never starts one only to show itself). */
  isRunning(workspaceId: string): boolean;
  /** Opens the source in its workspace's window, opening the window when needed. */
  openSource(workspaceId: string, sourceId: string, title: string): Promise<void>;
  add(workspaceId: string, text: string, options: { kind?: string; findPdf?: boolean }): Promise<AddOutcome>;
  /** A workspace host's command (`web_read_identifiers`, `web_find_pdf`). */
  invoke<T>(command: string, args: Record<string, unknown>, workspaceId: string): Promise<T>;
  saveNote(workspaceId: string, text: string): Promise<void>;
  /** The front window, else the workspaces window. */
  openKey(): void;
  settings(): void;
  quit(): void;
  /** Zotero sync (Settings › Zotero): whether it is on, and whether it runs now. */
  zotero(): { on: boolean; syncing: boolean };
  /** Whether the icon is in the menu bar (the panel polls only then). */
  active(): boolean;
  /** The icon's state changed. */
  onState(state: TrayState): void;
  /** Loads the renderer at `#tray`. */
  load(window: BrowserWindow): void;
  webPreferences: WebPreferences;
}

/** A source row: what the three actions need. */
export interface PanelSource {
  workspaceId: string;
  workspaceName?: string;
  sourceId: string;
  title: string;
  byline?: string;
  kind?: string;
}
/** Background work that runs now. */
export interface PanelWork {
  id: string;
  name: string;
  detail: string;
  /** Which wait to draw (renderer/motion.tsx's Waiting kinds). */
  wait: "syncing" | "indexing" | "reading" | "importing" | "details" | "spinner";
}
/** Something that needs the person, with the button that settles it. */
export interface PanelNeed {
  id: string;
  icon: "warning" | "retracted" | "wordProcessorAddin";
  title: string;
  detail: string;
  action?: { label: string; op: "settings" | "open"; source?: PanelSource };
}
export interface PanelConnection {
  id: string;
  icon: "browserExtension" | "wordProcessorAddin" | "zotero";
  name: string;
  ok: boolean;
  detail: string;
}
export interface PanelState {
  workspaces: { id: string; name: string }[];
  workspaceId: string | null;
  work: PanelWork[];
  needs: PanelNeed[];
  recent: PanelSource[];
  connected: PanelConnection[];
}

const WIDTH = 372;
const MIN_HEIGHT = 120;
const MAX_HEIGHT = 580;
/** How often the icon's state is read while the icon is shown. */
const POLL_MS = 4_000;
/** How often what needs the person is read again (it touches files and open libraries). */
const NEEDS_MS = 30_000;

const WAIT_OF: Record<string, PanelWork["wait"]> = {
  "org.key.zotero": "syncing",
  "org.key.search": "indexing",
  "org.key.ocr": "reading",
  "org.key.pdf": "reading",
  "org.key.metadata": "details",
  "org.key.bibtex": "importing",
  "org.key.endnote": "importing",
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "Okafor, Brenner & Tanaka · 2023" from a source's creators and year. */
export function byline(source: { creators?: unknown; year?: unknown; date?: unknown }): string {
  const names = (Array.isArray(source.creators) ? source.creators : [])
    .map((c) => (c && typeof c === "object" ? String((c as { family?: unknown; name?: unknown; literal?: unknown }).family ?? (c as { name?: unknown }).name ?? (c as { literal?: unknown }).literal ?? "") : String(c ?? "")))
    .filter(Boolean);
  const who = names.length > 3 ? `${names[0]} et al.` : names.length > 1 ? `${names.slice(0, -1).join(", ")} & ${names.at(-1)}` : (names[0] ?? "");
  const year = typeof source.year === "number" ? String(source.year) : typeof source.date === "string" ? (source.date.match(/\d{4}/)?.[0] ?? "") : "";
  return [who, year].filter(Boolean).join(" · ");
}

/** The work running now, from the kernel's ledger: plugins with a call or a job under way. */
export function workOf(activity: SchedulerActivity | undefined): PanelWork[] {
  return (activity?.rows ?? [])
    .filter((row: ActivityRow) => !row.renderer && row.state !== "paused" && (row.running > 0 || row.jobs.some((j) => j.running)))
    .map((row) => ({
      id: row.plugin,
      name: row.name,
      detail: row.queued > 0 ? `Working, ${plural(row.queued, "more task")} waiting` : "Working in the background",
      wait: WAIT_OF[row.plugin] ?? "spinner",
    }));
}

interface AddinStatus {
  state: "no-app" | "not-installed" | "outdated" | "pending" | "installed" | "disabled" | "incompatible";
  running?: boolean;
}
const ADDIN_APPS = [
  { app: "word", name: "Word" },
  { app: "libreoffice", name: "LibreOffice" },
] as const;

export class TrayPanel {
  private window: BrowserWindow | undefined;
  private ready = false;
  private hiddenAt = 0;
  /** Where adds and notes go: the panel's workspace picker, the last-used workspace at first. */
  private target: string | undefined;
  private needs: PanelNeed[] = [];
  private needsAt = 0;
  private addins: { app: string; name: string; status: AddinStatus }[] = [];
  /** What needs the person, as last shown in the panel: the dot waits for something newer. */
  private seen = "";
  private working = false;
  private timer: ReturnType<typeof setInterval>;
  private polling = false;

  constructor(private readonly host: TrayPanelHost) {
    this.timer = setInterval(() => void this.poll(), POLL_MS);
    this.timer.unref?.();
    ipcMain.handle("key:tray-panel", (event, op: unknown, payload: unknown) => {
      if (!this.window || this.window.isDestroyed() || event.sender !== this.window.webContents) throw Error("Not the menu bar panel");
      return this.handle(String(op), (payload ?? {}) as Record<string, unknown>);
    });
  }

  /** A click on the icon: opens the panel under it, or closes it when it is open. */
  toggle(bounds: Bounds) {
    if (this.window && !this.window.isDestroyed() && this.window.isVisible()) return this.hide();
    // The click that took focus from the panel already closed it: this click only closes.
    if (Date.now() - this.hiddenAt < 300) return;
    this.open(bounds);
  }

  private open(bounds: Bounds) {
    const area = screen.getDisplayNearestPoint({ x: Math.round(bounds.x + bounds.width / 2), y: Math.round(bounds.y + bounds.height / 2) }).workArea;
    const x = Math.round(Math.min(Math.max(bounds.x + bounds.width / 2 - WIDTH / 2, area.x + 8), area.x + area.width - WIDTH - 8));
    const y = Math.round(Math.max(bounds.y + bounds.height + 4, area.y + 4));
    if (!this.window || this.window.isDestroyed()) {
      const mac = process.platform === "darwin";
      const win = new BrowserWindow({
        width: WIDTH,
        height: 420,
        x,
        y,
        frame: false,
        resizable: false,
        movable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        alwaysOnTop: true,
        skipTaskbar: true,
        show: false,
        title: "Key",
        // A non-activating panel on macOS, as menu bar extras are: it takes the keyboard without
        // bringing Key's windows forward.
        ...(mac ? { type: "panel" as const, vibrancy: "menu" as const, visualEffectState: "active" as const, backgroundColor: "#00000000", roundedCorners: true } : {}),
        webPreferences: this.host.webPreferences,
      });
      this.window = win;
      this.ready = false;
      win.on("blur", () => this.hide());
      win.on("closed", () => {
        if (this.window === win) this.window = undefined;
      });
      win.once("ready-to-show", () => {
        this.ready = true;
        this.present();
      });
      this.host.load(win);
      return;
    }
    this.window.setPosition(x, y);
    if (this.ready) this.present();
  }

  private present() {
    const win = this.window;
    if (!win || win.isDestroyed()) return;
    win.show();
    win.focus();
    win.webContents.send("tray-panel-shown");
    // Opening the panel shows what needs the person: the dot goes until something new comes.
    this.seen = this.signature();
    this.report();
  }

  hide() {
    const win = this.window;
    if (!win || win.isDestroyed() || !win.isVisible()) return;
    this.hiddenAt = Date.now();
    win.hide();
  }

  close() {
    clearInterval(this.timer);
    ipcMain.removeHandler("key:tray-panel");
    if (this.window && !this.window.isDestroyed()) this.window.destroy();
  }

  private signature() {
    return this.needs.map((n) => `${n.id}:${n.title}`).join("|");
  }

  private report() {
    const signature = this.signature();
    this.host.onState({ working: this.working, waiting: !!signature && signature !== this.seen });
  }

  /** The icon's state, read every few seconds while the icon is shown. */
  private async poll() {
    if (this.polling || !this.host.active()) return;
    this.polling = true;
    try {
      const activity = await this.host.run<SchedulerActivity>("scheduler.activity.list", {}).catch(() => undefined);
      this.working = workOf(activity).length > 0 || this.host.zotero().syncing;
      if (Date.now() - this.needsAt > NEEDS_MS) await this.readNeeds();
      this.report();
    } finally {
      this.polling = false;
    }
  }

  /** Key Cite's state in each app, and new retraction notices in the libraries that are open. */
  private async readNeeds() {
    this.needsAt = Date.now();
    const addins = await Promise.all(
      ADDIN_APPS.map(async ({ app, name }) => {
        const status = await this.host.run<AddinStatus>("office.addin.status", { app }).catch(() => undefined);
        return status ? { app, name, status } : undefined;
      }),
    );
    this.addins = addins.filter((a): a is NonNullable<typeof a> => !!a);
    const needs: PanelNeed[] = [];
    for (const { app, name, status } of this.addins) {
      if (status.state === "pending")
        needs.push({ id: `addin:${app}`, icon: "wordProcessorAddin", title: `Restart ${name} to finish installing Key Cite`, detail: `Key Cite goes into ${name} the next time it starts.` });
      else if (status.state === "outdated")
        needs.push({ id: `addin:${app}`, icon: "wordProcessorAddin", title: `An update for Key Cite in ${name} is ready`, detail: "You can install it in Settings.", action: { label: "Settings…", op: "settings" } });
    }
    const workspaces = await this.host.workspaces().catch(() => []);
    for (const w of workspaces) {
      if (!this.host.isRunning(w.id)) continue;
      const summary = await this.host
        .run<{ unseen: number; items: { id: string; title: string; retracted: boolean }[] }>("metadata.retraction.list", { workspaceId: w.id })
        .catch(() => undefined);
      if (!summary?.unseen) continue;
      const first = summary.items[0];
      needs.push({
        id: `retraction:${w.id}`,
        icon: "retracted",
        title: summary.unseen === 1 ? "A source has a new retraction or correction notice" : `${summary.unseen} sources have new retraction or correction notices`,
        detail: first ? `${first.title} · ${w.name}` : w.name,
        ...(first ? { action: { label: "Show", op: "open" as const, source: { workspaceId: w.id, sourceId: first.id, title: first.title } } } : {}),
      });
    }
    this.needs = needs;
  }

  private workspaceId(workspaces: { id: string }[]) {
    if (this.target && workspaces.some((w) => w.id === this.target)) return this.target;
    const last = this.host.lastWorkspace();
    this.target = last && workspaces.some((w) => w.id === last) ? last : workspaces[0]?.id;
    return this.target;
  }

  private async state(): Promise<PanelState> {
    const workspaces = await this.host.workspaces().catch(() => []);
    const workspaceId = this.workspaceId(workspaces) ?? null;
    const [activity] = await Promise.all([this.host.run<SchedulerActivity>("scheduler.activity.list", {}).catch(() => undefined), this.readNeeds()]);
    const work = workOf(activity);
    const zotero = this.host.zotero();
    if (zotero.syncing && !work.some((w) => w.id === "org.key.zotero")) work.push({ id: "org.key.zotero", name: "Zotero", detail: "Syncing with Zotero", wait: "syncing" });
    this.working = work.length > 0;
    this.seen = this.signature();
    this.report();
    // The newest sources of the workspace adds go to (its host starts if it was not running: one
    // library, never all of them).
    const name = workspaces.find((w) => w.id === workspaceId)?.name;
    const recent = workspaceId
      ? await this.host
          .run<{ items: { id: string; title?: string; kind?: string; creators?: unknown; year?: unknown; date?: unknown }[] }>("library.source.list", { workspaceId, limit: 4, offset: 0, sort: "added", descending: true })
          .then((page) => page.items.map((s) => ({ workspaceId, workspaceName: name, sourceId: s.id, title: s.title || "Untitled", byline: byline(s), kind: s.kind })))
          .catch(() => [])
      : [];
    const connected: PanelConnection[] = [];
    const bridge = await this.host.run<{ browsers?: { id: string; name: string; connected: boolean }[] }>("browserBridge.status", {}).catch(() => undefined);
    for (const b of bridge?.browsers ?? [])
      connected.push({ id: `browser:${b.id}`, icon: "browserExtension", name: b.name, ok: b.connected, detail: b.connected ? "The Key extension is connected." : "Paired. The browser is not connected now." });
    for (const { app, name: appName, status } of this.addins) {
      const detail: Partial<Record<AddinStatus["state"], string>> = {
        installed: status.running ? `Key Cite is ready in ${appName}.` : `Key Cite is installed. ${appName} is not running.`,
        pending: `Key Cite goes in when ${appName} restarts.`,
        outdated: "An update for Key Cite is ready.",
        disabled: `Key Cite is turned off in ${appName}.`,
        incompatible: `This version of ${appName} can't run Key Cite.`,
      };
      const text = detail[status.state];
      if (text) connected.push({ id: `addin:${app}`, icon: "wordProcessorAddin", name: appName, ok: status.state === "installed" && !!status.running, detail: text });
    }
    if (zotero.on) connected.push({ id: "zotero", icon: "zotero", name: "Zotero", ok: true, detail: zotero.syncing ? "Syncing now." : "Sync with Zotero is on." });
    return { workspaces, workspaceId, work, needs: this.needs, recent, connected };
  }

  private async search(text: string): Promise<PanelSource[]> {
    const query = text.trim();
    if (query.length < 2) return [];
    const found = await this.host.run<{ titles: { kind: string; id: string; title?: string; anchor?: string | null; byline?: string; sourceKind?: string; workspaceId?: string; workspaceName?: string }[] }>("library.find.all", {
      text: query,
      kinds: ["source"],
      titlesOnly: true,
      limit: 12,
      first: this.target ?? this.host.lastWorkspace() ?? null,
    });
    return (found?.titles ?? [])
      .filter((hit) => hit.kind === "source" && !hit.anchor && hit.workspaceId)
      .slice(0, 8)
      .map((hit) => ({ workspaceId: hit.workspaceId!, workspaceName: hit.workspaceName, sourceId: hit.id, title: hit.title || "Untitled", byline: hit.byline, kind: hit.sourceKind }));
  }

  /** The source's in-text citation or its reference, in the workspace's citation style, on the
   *  clipboard as the shell puts citations there: pasted in Key it is a live citation. */
  private async copy(workspaceId: string, sourceId: string, mode: "in-text" | "reference"): Promise<string> {
    type Rendered = {
      citations: { text: string; html: string; rtf: string; written?: { html?: string } }[];
      hrefs?: string[];
      bibliography?: { entries: { text: string; html: string; rtf: string }[] };
    };
    const payload: CitePayload = { v: 1, workspaceId, items: [{ sourceId }], mode };
    if (mode === "in-text") {
      const out = await this.host.run<Rendered>("library.cite.render", { workspaceId, citations: [{ items: [{ id: sourceId }] }], bibliography: false, links: true, as: ["html"] });
      const c = out.citations[0];
      if (!c) throw Error("Key could not format this citation.");
      const html = c.written?.html || (out.hrefs?.[0] ? `<a href="${escapeHtml(out.hrefs[0])}">${escapeHtml(c.text)}</a>` : c.html);
      write(citeClipboard(payload, { text: c.text, html, rtf: rtfDocument([c.rtf]) }));
      return c.text;
    }
    const out = await this.host.run<Rendered>("library.cite.render", { workspaceId, ids: [sourceId], bibliography: true, links: true });
    const entries = out.bibliography?.entries ?? [];
    if (!entries.length) throw Error("This citation style has no reference list.");
    write(
      citeClipboard(payload, {
        text: entries.map((e) => e.text).join("\n\n"),
        html: entries.map((e) => `<div class="csl-entry">${e.html}</div>`).join(""),
        rtf: rtfDocument(entries.map((e) => e.rtf)),
      }),
    );
    return entries[0].text;
  }

  private async handle(op: string, p: Record<string, unknown>): Promise<unknown> {
    const text = typeof p.text === "string" ? p.text : "";
    const workspaceId = typeof p.workspaceId === "string" ? p.workspaceId : "";
    switch (op) {
      case "state":
        return this.state();
      case "search":
        return this.search(text);
      case "copy":
        return this.copy(workspaceId, String(p.sourceId ?? ""), p.mode === "reference" ? "reference" : "in-text");
      case "open":
        this.hide();
        await this.host.openSource(workspaceId, String(p.sourceId ?? ""), String(p.title ?? ""));
        return null;
      case "add":
        return this.host.add(workspaceId || this.target || "", text, { kind: typeof p.kind === "string" ? p.kind : undefined, findPdf: p.findPdf === true ? true : p.findPdf === false ? false : undefined });
      // What pasted text is, read as the Add sheet reads it.
      case "read": {
        const ws = workspaceId || this.target || "";
        if (!ws || !text.trim()) return [];
        return this.host.invoke("web_read_identifiers", { text }, ws);
      }
      // Find PDF for a source just added, the library's usual way (open access, then the
      // connected browser), with no window opened.
      case "find-pdf":
        return this.host.invoke("web_find_pdf", { id: String(p.sourceId ?? ""), title: String(p.title ?? ""), through: "one" }, workspaceId || this.target || "");
      case "note":
        await this.host.saveNote(workspaceId || this.target || "", text);
        return null;
      case "workspace":
        this.target = workspaceId || this.target;
        return this.state();
      case "resize": {
        const win = this.window;
        const height = Math.round(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Number(p.height) || 0)));
        if (win && !win.isDestroyed()) {
          const [x, y] = win.getPosition();
          win.setBounds({ x, y, width: WIDTH, height });
        }
        return null;
      }
      case "hide":
        this.hide();
        return null;
      case "openKey":
        this.hide();
        this.host.openKey();
        return null;
      case "settings":
        this.hide();
        this.host.settings();
        return null;
      case "quit":
        this.host.quit();
        return null;
      default:
        throw Error("Unknown menu bar panel request");
    }
  }
}

function write(content: { text: string; html?: string; rtf?: string }) {
  // Smokes run side by side: with KEY_TEST_CLIPBOARD each app keeps its copies to itself.
  if (process.env.KEY_TEST_CLIPBOARD === "1") return void ((globalThis as { __keyClipboard?: unknown }).__keyClipboard = content);
  clipboard.write({ text: content.text, ...(content.html ? { html: content.html } : {}), ...(content.rtf ? { rtf: content.rtf } : {}) });
}

const escapeHtml = (value: string) => value.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** One RTF document of fragments, as the citations plugin writes them (org.key.citations ui/cite.ts). */
function rtfDocument(fragments: string[]) {
  return `{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Times New Roman;}}\\f0\\fs24\n${fragments.map((f) => `{\\pard\\sa120 ${f}\\par}`).join("\n")}}`;
}
