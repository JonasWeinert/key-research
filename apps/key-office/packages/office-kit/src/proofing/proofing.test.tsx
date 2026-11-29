// @vitest-environment jsdom
// The proofing both editors share: the context menu's rows, the Language menu, the status bar's
// items, the host's language list, the Spelling & Grammar pane on a source, and Custom Dictionary.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { languageList } from "../dialogs/shared/language";
import { EditorContext, EditorController, EditorRegistry, kitRegistry, type EditorSnapshot } from "../state/editor";
import { DictionaryDialog, dictionaryWord } from "./dictionary";
import { languageMenuItems, proofMenuItems, proofRows } from "./menu";
import { checkSpelling, registerSpellingPane, SPELLING_PANE, type SpellIssue, type SpellingSource } from "./pane";
import { proofLanguages, QUICK_LANGUAGES } from "./languages";
import { proofingStatus } from "./status";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.scrollIntoView = function () {};

const labels = (items: { label?: string; kind?: string }[]) => items.map((i) => i.label ?? i.kind);

function fakeEditor(registry: EditorRegistry, answers: Record<string, unknown> = {}, log: unknown[] = []) {
  const listeners = new Set<() => void>();
  const ed = {
    state: { doc: 1, selection: { collapsed: true }, format: { lang: "de-DE" }, panes: [] as string[], commands: {} },
    registry,
    client: {
      run: async (cmd: string, a: Record<string, unknown>) => {
        log.push([cmd, a]);
        const v = answers[cmd];
        return typeof v === "function" ? (v as (a: unknown) => unknown)(a) : v;
      },
    },
    subscribe: (l: () => void) => (listeners.add(l), () => listeners.delete(l)),
    togglePane: (id: string, show?: boolean) => {
      log.push(["pane", id, show]);
      ed.state = { ...ed.state, panes: show === false ? [] : [id] };
      for (const l of listeners) l();
    },
    run: async (id: string) => void log.push(["run", id]),
    openDialog: (id: string) => void log.push(["dialog", id]),
  };
  return ed as unknown as EditorController & { state: EditorSnapshot };
}

let root: ReturnType<typeof createRoot> | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});
async function render(editor: EditorController, node: React.ReactNode) {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(<EditorContext.Provider value={editor}>{node}</EditorContext.Provider>));
  await act(async () => new Promise((r) => setTimeout(r, 0)));
}
async function click(text: string) {
  const el = [...document.body.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.trim() === text);
  if (!el) throw new Error(`no ${text}: ${document.body.textContent}`);
  await act(async () => {
    el.click();
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe("context menu rows", () => {
  it("are the same for every editor: corrections, Ignore All, Add to Dictionary, Spelling & Grammar…", () => {
    const done: string[] = [];
    const actions = { replace: (_: EditorController, t: string) => done.push(`replace ${t}`), ignoreAll: () => done.push("ignore"), addToDictionary: () => done.push("learn") };
    const items = proofMenuItems({ kind: "spelling" }, ["the", "ten", "a", "b", "c", "d", "e"], actions);
    expect(labels(items)).toEqual(["Possible spelling mistake", "the", "ten", "a", "b", "c", "d", "Ignore All", "Add to Dictionary", "Spelling & Grammar…", "separator"]);
    for (const i of items) if ("action" in i && i.action) i.action({} as EditorController);
    expect(done).toEqual(["replace the", "replace ten", "replace a", "replace b", "replace c", "replace d", "ignore", "learn"]);
    expect(labels(proofMenuItems({ kind: "spelling" }, "checking", actions))).toContain("Checking…");
    // A grammar rule: its message and its own fixes, no dictionary rows.
    expect(proofRows({ kind: "grammar", message: "Repeated word", suggestions: ["the"] }, "checking")).toEqual({ heading: "Repeated word", suggestions: ["the"], dictionary: false });
  });
});

describe("Language menu", () => {
  it("offers the quick languages, Do Not Check, the dialog on the selection or all text, and the dictionary", () => {
    const items = languageMenuItems({ mark: "format.language", all: "format.languageAll", dictionary: "review.dictionary" });
    expect(items.slice(0, QUICK_LANGUAGES.length).map((i) => ("params" in i ? i.params : null))).toEqual(QUICK_LANGUAGES.map((lang) => ({ lang })));
    expect(labels(items.slice(QUICK_LANGUAGES.length))).toEqual(["separator", "Do Not Check Spelling or Grammar", "Set Proofing Language…", "Set for All Text…", "Custom Dictionary…"]);
    const all = items.find((i) => "label" in i && i.label === "Set for All Text…")!;
    expect(all).toMatchObject({ cmd: "ui.dialog", params: { name: "language", scope: "all" }, about: "format.languageAll" });
    const s = { format: { lang: "de-de", extra: {} } } as unknown as EditorSnapshot;
    const german = items.find((i) => "params" in i && (i.params as { lang?: string })?.lang === "de-DE")!;
    expect("checked" in german && german.checked!(s, {} as EditorController)).toBe(true);
    // An editor's own rows come last.
    expect(labels(languageMenuItems({ mark: "review.language", extra: [{ cmd: "file.options", label: "Language Preferences…" }] })).slice(-2)).toEqual(["separator", "Language Preferences…"]);
  });
});

describe("status bar", () => {
  it("says the same in both editors, for the document or the slide", () => {
    expect(proofingStatus({ on: true, issues: 2, scope: "document" })).toMatchObject({ icon: "proofingIssues", tip: "2 proofing issues in this document. Click to check spelling and grammar." });
    expect(proofingStatus({ on: true, issues: 1, scope: "slide" }).tip).toBe("1 proofing issue on this slide. Click to check spelling and grammar.");
    expect(proofingStatus({ on: true, issues: 0, scope: "slide" }).tip).toBe("No proofing errors on this slide");
    expect(proofingStatus({ on: true, issues: null, scope: "document" }).label).toBe("Checking…");
    expect(proofingStatus({ on: false, issues: 3, scope: "document" }).tip).toContain("off");
  });
});

describe("languages", () => {
  it("are the host's, with how each is spelled, and a document's own one is added", async () => {
    const reg = new EditorRegistry(kitRegistry);
    const log: unknown[] = [];
    const host = [{ tag: "en-US", check: "dictionary" }, { tag: "de-DE", check: "system" }];
    const ed = fakeEditor(reg, { "proof.languages": (a: { also?: string[] }) => ({ languages: [...host, ...(a.also ?? []).map((tag) => ({ tag, check: "none" }))] }) }, log);
    expect(await proofLanguages(ed, "de-DE")).toEqual(host);
    expect((await proofLanguages(ed, "kl-GL")).map((l) => l.tag)).toEqual(["en-US", "de-DE", "kl-GL"]);
    expect(log.filter((l) => (l as unknown[])[0] === "proof.languages")).toHaveLength(2);
    const list = languageList(await proofLanguages(ed), "en-US");
    expect(list.find((l) => l.key === "de-DE")?.detail).toBe("de-DE · macOS spelling");
    expect(list.find((l) => l.key === "en-US")?.detail).toBe("en-US");
  });
});

describe("Spelling & Grammar pane", () => {
  const issue = (word: string, o: Partial<SpellIssue> = {}): SpellIssue => ({ key: word, kind: "spelling", word, suggestions: [`${word}!`], before: "a ", after: " b", lang: "en-US", ...o });
  function source(list: SpellIssue[], log: string[]): SpellingSource {
    let at = 0;
    return {
      next: async (restart) => (restart && (at = 0), list[at] ?? null),
      ignoreOnce: async (i) => void (log.push(`once ${i.word}`), at++),
      ignoreAll: async (i) => void (log.push(`all ${i.word}`), at++),
      addToDictionary: async (i) => void (log.push(`learn ${i.word}`), at++),
      change: async (i, to, all) => void (log.push(`${all ? "change all" : "change"} ${i.word}→${to}`), at++),
      left: () => list.length - at,
    };
  }

  it("walks the issues with the same buttons in every editor", async () => {
    const reg = new EditorRegistry(kitRegistry);
    const log: string[] = [];
    registerSpellingPane(reg, () => source([issue("teh"), issue("wrod"), issue("is is", { kind: "grammar", message: "Repeated word", suggestions: ["is"] })], log));
    const ed = fakeEditor(reg);
    // review.spelling (the ribbon, F7, the status bar) starts a check and shows the pane.
    await act(async () => reg.uiCommand("review.spelling")!(ed, {}));
    expect(ed.state.panes).toEqual([SPELLING_PANE]);
    const Pane = reg.paneFor(SPELLING_PANE)!.component;
    await render(ed, <Pane editor={ed} close={() => {}} />);
    expect(document.body.textContent).toContain("Not in Dictionary");
    expect(document.body.textContent).toContain("a teh b");
    expect([...document.body.querySelectorAll("button")].map((b) => b.textContent?.trim())).toEqual(expect.arrayContaining(["teh!", "Ignore Once", "Ignore All", "Add to Dictionary", "Change", "Change All"]));
    await click("teh!");
    expect(log).toEqual(["change teh→teh!"]);
    await click("Ignore All");
    // A grammar issue: its rule, no dictionary buttons.
    expect(document.body.textContent).toContain("Repeated word");
    expect([...document.body.querySelectorAll("button")].map((b) => b.textContent?.trim())).not.toContain("Add to Dictionary");
    await click("Ignore Once");
    expect(log).toEqual(["change teh→teh!", "all wrod", "once is is"]);
    expect(document.body.textContent).toContain("The spelling and grammar check is complete.");
    await click("Check Again");
    expect(document.body.textContent).toContain("teh");
    await act(async () => checkSpelling(ed));
  });
});

describe("Custom Dictionary", () => {
  it("lists Key's words, adds and removes them", async () => {
    expect(dictionaryWord(" Key ")).toBe("Key");
    expect(dictionaryWord("two words")).toBeNull();
    let words = ["alpha"];
    const log: unknown[] = [];
    const ed = fakeEditor(new EditorRegistry(kitRegistry), {
      "proof.dictionary": (a: { add?: string[]; remove?: string[] }) => {
        words = [...words.filter((w) => !a.remove?.includes(w)), ...(a.add ?? [])].sort();
        return { words, file: "/k/custom-dictionary.txt" };
      },
    }, log);
    await render(ed, <DictionaryDialog editor={ed} props={{}} close={() => {}} />);
    expect(document.body.textContent).toContain("alpha");
    expect(document.body.textContent).toContain("/k/custom-dictionary.txt");
    const input = document.body.querySelector<HTMLInputElement>("input[aria-label='New word']")!;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(input, "Zwonkle");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("Add");
    expect(words).toEqual(["Zwonkle", "alpha"]);
    expect(log).toContainEqual(["proof.dictionary", { doc: 1, add: ["Zwonkle"] }]);
  });
});

describe("a host with its own spelling settings", () => {
  it("opens them instead of the editors' Custom Dictionary and AutoCorrect dialogs", () => {
    const opened: unknown[] = [];
    const shown: unknown[] = [];
    const host = { proofing: { openSettings: (topic?: string) => void opened.push(topic) } };
    const ed = { host, snapshot: { dialogs: [] }, dialogKey: 0, setDialogs: (d: unknown) => void shown.push(d) };
    const open = (id: string, on: unknown) => EditorController.prototype.openDialog.call(on as EditorController, id);
    open("dictionary", ed);
    open("autoCorrect", ed);
    expect(opened).toEqual(["dictionary", "autocorrect"]);
    expect(shown).toEqual([]);
    // Other dialogs, and the same ones without the host's settings, open as before.
    open("language", ed);
    open("dictionary", { ...ed, host: {} });
    expect(shown).toHaveLength(2);
  });
});
