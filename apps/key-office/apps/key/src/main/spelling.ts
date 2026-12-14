// Key's one spelling and AutoCorrect service (docs/spelling.md): one engine choice, one user
// dictionary, one Ignore All list and one AutoCorrect list for notes, text fields, canvas text and
// the office editors.
//
// - Text in the page (notes, fields, canvas text) is spelled by Chromium's checker as you type;
//   its context menu here offers the corrections, Ignore All and Add to Dictionary.
// - The office editors draw their text, so Chromium can't see it. With the browser engine the
//   office host asks for words (`proof.wanted` event); they are checked here with Chromium's
//   checker (`webFrame.isWordMisspelled`, many words a question, in a hidden page so no window
//   waits) and answered (`proof.verdicts`). With the system engine the host asks macOS itself.
// - Key's user dictionary is the host's file (userData/custom-dictionary.txt); every word in it is
//   also given to Chromium (`session.addWordToSpellCheckerDictionary`), so the page's text accepts
//   it. On macOS that teaches macOS's spell checker too. Ignore All words are given to Chromium for
//   the session only and taken back at quit (and at the next start, after a crash).
import { BrowserWindow, Menu, WebContentsView, ipcMain, session, type ContextMenuParams, type IpcMainEvent, type MenuItemConstructorOptions, type WebContents } from "electron";
import { readFile, rename, writeFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { autoCorrectRules, dictionaryWord, engineEntries, engineSteps, sanitizeSpelling, type AutoCorrectEntry, type OfficeEngine, type SpellingSetting } from "../shared/spelling";
import type { OfficeHost } from "../../../../../../plugins/org.key.office/main/office-host";

/** Words checked per round trip to the hidden page. */
const BATCH = 400;
/** The hidden checker page closes after this long unused (it is a renderer process of its own,
 *  about 20 MB) and opens again for the next words. */
const WORKER_IDLE_MS = 60_000;
const WORKER_TIMEOUT_MS = 10_000;

export interface SpellingDeps {
  office: () => OfficeHost | undefined;
  setting: () => SpellingSetting;
  save: (setting: SpellingSetting) => Promise<SpellingSetting>;
  /** Tells every window (renderer/spelling listens). */
  broadcast: (value: unknown) => void;
  dictionaryFile: string;
}

/** Chromium's own dictionary. On macOS a word added there is learned by macOS's spell checker,
 *  which every app reads: a test run (KEY_TEST_MODE) must leave the Mac as it found it, so
 *  there the words are only noted (`__keyTest.spellingWords`) for the smoke to read. */
const chromium = {
  add(word: string) {
    const test = (globalThis as { __keyTest?: { spellingWords?: string[] } }).__keyTest;
    if (process.env.KEY_TEST_MODE === "1") return void (test ? (test.spellingWords ??= []).push(`+${word}`) : undefined);
    session.defaultSession.addWordToSpellCheckerDictionary(word);
  },
  remove(word: string) {
    const test = (globalThis as { __keyTest?: { spellingWords?: string[] } }).__keyTest;
    if (process.env.KEY_TEST_MODE === "1") return void (test ? (test.spellingWords ??= []).push(`-${word}`) : undefined);
    session.defaultSession.removeWordFromSpellCheckerDictionary(word);
  },
};

/** The host's environment for Key's choice (read when it starts). */
export function spellingEnv(s: SpellingSetting): Record<string, string> {
  return { KEY_OFFICE_SPELLING: s.engine, KEY_OFFICE_GRAMMAR: s.grammar ? "1" : "0", KEY_OFFICE_CHECK_SPELLING: s.checkAsYouType ? "1" : "0" };
}

export class SpellingService {
  private worker?: WebContents;
  /** Held so the view (and its page) isn't collected while in use. */
  private workerView?: WebContentsView;
  private workerReady?: Promise<WebContents>;
  private workerIdle?: ReturnType<typeof setTimeout>;
  private draining = false;
  private drainAgain = false;
  /** Ignore All this session (also given to the host when it starts again). */
  private ignored = new Set<string>();
  private readonly sessionWordsFile: string;
  private systemReplacements: AutoCorrectEntry[] | null = null;

  constructor(private readonly deps: SpellingDeps) {
    this.sessionWordsFile = join(dirname(deps.dictionaryFile), "spelling-session-words.json");
  }

  /** At launch: Chromium's checker as Key's settings say, last session's ignored words taken
   *  back, Key's dictionary given to Chromium. */
  async start(): Promise<void> {
    this.applyChromium(this.deps.setting());
    await this.forgetSessionWords();
    for (const w of await this.fileWords()) await this.teach(w);
  }

  /** At quit: the session's ignored words leave Chromium's (and macOS's) dictionary. */
  async stop(): Promise<void> {
    // At once, before the app is gone; the file is cleared after.
    for (const w of this.taught) chromium.remove(w);
    this.taught.clear();
    await this.forgetSessionWords();
    this.closeWorker();
  }

  /** Lets the hidden checker page go (its renderer process ends); the next check opens it again. */
  private closeWorker(): void {
    if (this.workerIdle) clearTimeout(this.workerIdle);
    this.workerIdle = undefined;
    if (this.worker && !this.worker.isDestroyed()) this.worker.close();
  }

  /** Closes the checker page once it has been unused for `WORKER_IDLE_MS`. */
  private releaseWhenIdle(): void {
    if (this.workerIdle) clearTimeout(this.workerIdle);
    this.workerIdle = setTimeout(() => {
      if (this.draining) return this.releaseWhenIdle();
      this.closeWorker();
    }, WORKER_IDLE_MS);
    this.workerIdle.unref?.();
  }

  setting(): SpellingSetting {
    return this.deps.setting();
  }

  async update(patch: Partial<SpellingSetting>): Promise<SpellingSetting> {
    const before = this.deps.setting();
    const next = await this.deps.save(sanitizeSpelling({ ...before, ...patch, autocorrect: { ...before.autocorrect, ...(patch.autocorrect ?? {}) } }));
    this.applyChromium(next);
    const office = this.deps.office();
    if (office?.running() && (before.engine !== next.engine || before.grammar !== next.grammar || before.checkAsYouType !== next.checkAsYouType))
      await office.invoke("proof.configure", { engine: next.engine, grammar: next.grammar, checkAsYouType: next.checkAsYouType }).catch(() => undefined);
    if (before.engine !== next.engine && next.engine === "browser") void this.drain();
    // Open documents and decks take the new list at once.
    if (JSON.stringify(before.autocorrect) !== JSON.stringify(next.autocorrect)) void this.syncAutoCorrect();
    this.deps.broadcast({ setting: next });
    return next;
  }

  private applyChromium(s: SpellingSetting) {
    session.defaultSession.setSpellCheckerEnabled(s.checkAsYouType);
  }

  // ── the host ───────────────────────────────────────────────────────────

  /** The host just started: it learns this session's Ignore All words. */
  hostStarted(): void {
    const office = this.deps.office();
    for (const word of this.ignored) void office?.invoke("proof.ignoreAll", { word }).catch(() => undefined);
  }

  /** The host's proofing events. */
  hostEvent(name: string, result: Record<string, unknown>): void {
    if (name === "proof.wanted") void this.drain();
    else if (name === "proof.dictionaryChanged") {
      const words = (k: string) => (Array.isArray(result[k]) ? (result[k] as unknown[]).filter((w): w is string => typeof w === "string") : []);
      for (const w of words("added")) void this.teach(w);
      for (const w of words("removed")) chromium.remove(w);
      this.deps.broadcast({ dictionary: true });
    } else if (name === "proof.ignored" && typeof result.word === "string") {
      void this.ignoreInBrowser(result.word);
      this.deps.broadcast({ ignored: true });
    }
  }

  /** Answers the host's wanted words with Chromium's checker until it wants none. */
  async drain(): Promise<void> {
    if (this.draining) return void (this.drainAgain = true);
    this.draining = true;
    try {
      do {
        this.drainAgain = false;
        const office = this.deps.office();
        if (!office?.running() || this.deps.setting().engine !== "browser") return;
        for (;;) {
          const { result } = await office.invoke("proof.wanted", { max: BATCH });
          const words = ((result as { words?: unknown[] }).words ?? []).filter((w): w is string => typeof w === "string");
          if (!words.length) break;
          const verdicts = await this.check(words);
          await office.invoke("proof.verdicts", { words: verdicts });
        }
      } while (this.drainAgain);
    } catch (error) {
      console.warn("[spelling] the browser's checker could not answer the document engine:", error);
    } finally {
      this.draining = false;
    }
  }

  private nextRequestId = 1;

  /** Sends one request to the hidden checker page over IPC and awaits its reply channel. */
  private askWorker<T>(w: WebContents, sendChannel: string, replyChannel: string, args: unknown[]): Promise<T> {
    if (w.isDestroyed()) return Promise.reject(new Error("Spelling checker closed"));
    const requestId = this.nextRequestId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error("Spelling checker timed out"));
      }, WORKER_TIMEOUT_MS);
      const onReply = (event: IpcMainEvent, id: number, payload: T) => {
        if (event.sender.id !== w.id || id !== requestId) return;
        cleanup();
        resolve(payload);
      };
      const onGone = () => {
        cleanup();
        reject(new Error("Spelling checker closed"));
      };
      const cleanup = () => {
        clearTimeout(timer);
        ipcMain.removeListener(replyChannel, onReply);
        w.removeListener("destroyed", onGone);
      };
      ipcMain.on(replyChannel, onReply);
      w.once("destroyed", onGone);
      w.send(sendChannel, requestId, ...args);
    });
  }

  /** Chromium's verdicts on `words`, with suggestions for the misspelled ones. A word at a time
   *  (about 0.5 ms each once warm on macOS, a misspelled word's suggestions about 10 ms):
   *  measured faster than asking about many words joined in one string. */
  async check(words: string[]): Promise<{ word: string; misspelled: boolean; suggestions: string[] }[]> {
    const page = await this.page();
    try {
      return await this.askWorker<{ word: string; misspelled: boolean; suggestions: string[] }[]>(page, "spelling:check", "spelling:result", [words]);
    } finally {
      this.releaseWhenIdle();
    }
  }

  /** A page on Key's session that only asks Chromium's checker (no content of its own). A view in
   *  no window, not a hidden window: it must never count among the app's windows. */
  private page(): Promise<WebContents> {
    if (this.worker && !this.worker.isDestroyed() && this.workerReady) return this.workerReady;
    const view = new WebContentsView({
      webPreferences: {
        session: session.defaultSession,
        preload: join(__dirname, "../preload/spelling.js"),
        spellcheck: true,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        backgroundThrottling: false,
      },
    });
    const w = view.webContents;
    this.workerView = view;
    // Nothing but this blank page ever loads in it.
    w.on("will-navigate", (e) => e.preventDefault());
    w.setWindowOpenHandler(() => ({ action: "deny" }));
    this.worker = w;
    // Chromium's checker starts a moment after the page: until then every word is "right".
    this.workerReady = w.loadURL("about:blank").then(async () => {
      for (let i = 0; i < 50 && !(await this.askWorker<boolean>(w, "spelling:probe", "spelling:probe-result", [])); i++) {
        await new Promise((r) => setTimeout(r, 100));
      }
      return w;
    });
    w.on("destroyed", () => {
      if (this.worker === w) (this.worker = undefined), (this.workerReady = undefined), (this.workerView = undefined);
    });
    return this.workerReady;
  }

  // ── dictionary and Ignore All ──────────────────────────────────────────

  /** Key's dictionary: through the host when it runs (it keeps the words in memory), else the file. */
  async dictionary(change: { add?: string[]; remove?: string[] } = {}): Promise<{ words: string[]; file: string }> {
    const add = (change.add ?? []).map(dictionaryWord).filter((w): w is string => !!w);
    const remove = (change.remove ?? []).map((w) => w.trim()).filter(Boolean);
    const office = this.deps.office();
    if (office?.running()) {
      const { result } = await office.invoke("proof.dictionary", { add, remove });
      const r = result as { words?: string[]; file?: string };
      return { words: r.words ?? [], file: r.file ?? this.deps.dictionaryFile };
    }
    const words = new Set(await this.fileWords());
    for (const w of add) words.add(w.toLowerCase());
    for (const w of remove) words.delete(w.toLowerCase());
    if (add.length || remove.length) {
      await writeAtomically(this.deps.dictionaryFile, [...words].sort().map((w) => `${w}\n`).join(""));
      for (const w of add) await this.teach(w);
      for (const w of remove) chromium.remove(w);
      this.deps.broadcast({ dictionary: true });
    }
    return { words: [...words].sort(), file: this.deps.dictionaryFile };
  }

  private async fileWords(): Promise<string[]> {
    const text = await readFile(this.deps.dictionaryFile, "utf8").catch(() => "");
    return text
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#"));
  }

  /** Ignore All: every editor, for this session. */
  async ignore(word: string): Promise<void> {
    const w = word.trim();
    if (!w) return;
    const office = this.deps.office();
    // The host tells us back (`proof.ignored`), and so do the office editors' own Ignore All.
    if (office?.running()) await office.invoke("proof.ignoreAll", { word: w });
    else await this.ignoreInBrowser(w);
    this.deps.broadcast({ ignored: true });
  }

  ignoredWords(): string[] {
    return [...this.ignored].sort();
  }

  private async ignoreInBrowser(word: string): Promise<void> {
    if (this.ignored.has(word)) return;
    this.ignored.add(word);
    const inDictionary = (await this.fileWords()).includes(word.toLowerCase());
    if (!inDictionary) await this.teach(word, true);
  }

  /** Gives Chromium a word (on macOS it teaches macOS's spell checker too). Words for this
   *  session only, and every word in a test run (which must leave the Mac as it found it), are
   *  noted and taken back at quit or at the next start. */
  private async teach(word: string, sessionOnly = false): Promise<void> {
    chromium.add(word);
    if (!sessionOnly) return;
    this.taught.add(word);
    const list = await this.sessionWords();
    if (!list.includes(word)) await writeAtomically(this.sessionWordsFile, JSON.stringify([...list, word]));
  }

  /** Words given to Chromium for this session only. */
  private taught = new Set<string>();

  private async sessionWords(): Promise<string[]> {
    try {
      const v = JSON.parse(await readFile(this.sessionWordsFile, "utf8"));
      return Array.isArray(v) ? v.filter((w): w is string => typeof w === "string") : [];
    } catch {
      return [];
    }
  }

  private async forgetSessionWords(): Promise<void> {
    const list = await this.sessionWords();
    if (!list.length) return;
    const keep = new Set(await this.fileWords());
    for (const w of list) if (!keep.has(w.toLowerCase())) chromium.remove(w);
    await writeAtomically(this.sessionWordsFile, "[]");
  }

  /** macOS's text replacements (System Settings › Keyboard › Text Replacements), from the host. */
  async replacements(): Promise<AutoCorrectEntry[]> {
    if (process.platform !== "darwin") return [];
    if (this.systemReplacements) return this.systemReplacements;
    const office = this.deps.office();
    if (!office?.available()) return [];
    const { result } = await office.invoke("proof.replacements", {});
    const list = ((result as { entries?: AutoCorrectEntry[] }).entries ?? []).filter((e) => typeof e?.from === "string" && typeof e?.to === "string");
    this.systemReplacements = list;
    return list;
  }

  // ── AutoCorrect in the office engines ──────────────────────────────────

  /** Key's AutoCorrect list and options into the engines of `docs` (every open one by default):
   *  WordCraft's and DeckCraft's own lists become Key's. */
  async syncAutoCorrect(docs?: number[]): Promise<void> {
    const office = this.deps.office();
    if (!office?.running()) return;
    const ac = this.deps.setting().autocorrect;
    const system = ac.systemReplacements ? await this.replacements().catch(() => []) : [];
    const rules = autoCorrectRules(ac, system);
    for (const doc of docs ?? office.openDocuments()) {
      try {
        let engine: OfficeEngine = "docx";
        let current = await office.invoke("cmd.run", { doc, id: "tools.autocorrect", params: {} }).catch(() => null);
        if (!current) {
          engine = "pptx";
          current = await office.invoke("cmd.run", { doc, id: "text.autocorrect", params: {} });
        }
        const value = (current.result as { value?: unknown }).value ?? current.result;
        const steps = engineSteps(engine, engineEntries(value), rules);
        for (let i = 0; i < steps.length; i += 1000) await office.invoke("cmd.runSteps", { doc, commands: steps.slice(i, i + 1000) });
      } catch (error) {
        console.warn(`[spelling] AutoCorrect could not be given to document ${doc}:`, error);
      }
    }
  }

  // ── the context menu over text in the page ─────────────────────────────

  /** Corrections, Ignore All and Add to Dictionary over a misspelled word, then the edit items,
   *  for text fields, notes and canvas text in `contents`. False: not over editable text. */
  contextMenu(contents: WebContents, params: ContextMenuParams, window: BrowserWindow): boolean {
    if (!params.isEditable && !params.misspelledWord) return false;
    const items: MenuItemConstructorOptions[] = [];
    const word = params.misspelledWord;
    if (word) {
      const suggestions = params.dictionarySuggestions.slice(0, 6);
      if (suggestions.length) for (const s of suggestions) items.push({ label: s, click: () => contents.replaceMisspelling(s) });
      else items.push({ label: "No Guesses Found", enabled: false });
      items.push(
        { type: "separator" },
        { label: "Ignore All", click: () => void this.ignore(word).catch(() => undefined) },
        { label: "Add to Dictionary", click: () => void this.dictionary({ add: [word] }).catch(() => undefined) },
        { label: "Spelling & AutoCorrect Settings…", click: () => contents.send("open-settings", SPELLING_SECTION) },
        { type: "separator" },
      );
    }
    if (params.isEditable) {
      const f = params.editFlags;
      items.push(
        { role: "cut", enabled: f.canCut },
        { role: "copy", enabled: f.canCopy },
        { role: "paste", enabled: f.canPaste },
        { type: "separator" },
        { role: "selectAll", enabled: f.canSelectAll },
      );
    } else if (params.selectionText) items.push({ role: "copy" });
    Menu.buildFromTemplate(items).popup({ window, x: params.x, y: params.y });
    return true;
  }
}

async function writeAtomically(path: string, text: string) {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, text);
  await rename(tmp, path);
}

/** The menu's settings entry and Settings' own windows open the section (renderer listens). */
export const SPELLING_SECTION = "spelling";
