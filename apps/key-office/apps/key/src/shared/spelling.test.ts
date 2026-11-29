import { describe, expect, it } from "vitest";
import { autoCorrectRules, cleanEntries, correction, DEFAULT_AUTOCORRECT, DEFAULT_SPELLING, engineEntries, engineSteps, sanitizeSpelling } from "./spelling";

const rules = (over: Partial<Parameters<typeof autoCorrectRules>[0]> = {}, system: { from: string; to: string }[] = []) =>
  autoCorrectRules({ ...DEFAULT_SPELLING.autocorrect, ...over }, system);

describe("the spelling setting", () => {
  it("defaults to the browser's checker with Key's AutoCorrect list, and keeps only what is valid", () => {
    expect(sanitizeSpelling(undefined)).toEqual(DEFAULT_SPELLING);
    const s = sanitizeSpelling({ engine: "hunspell", checkAsYouType: false, autocorrect: { entries: [{ from: "two words", to: "x" }, { from: "kx", to: "Key" }, { from: "kx", to: "Key!" }, { from: "", to: "y" }] } });
    expect(s.engine).toBe("browser");
    expect(s.checkAsYouType).toBe(false);
    // One entry per text it replaces, the last one wins.
    expect(s.autocorrect.entries).toEqual([{ from: "kx", to: "Key!" }]);
    expect(sanitizeSpelling({ engine: "system" }).engine).toBe("system");
    // An emptied list stays empty (not Key's list again).
    expect(sanitizeSpelling({ autocorrect: { entries: [] } }).autocorrect.entries).toEqual([]);
  });
});

describe("AutoCorrect as you type", () => {
  it("replaces a listed word when a space or punctuation ends it, keeping a capital", () => {
    const r = rules();
    expect(correction("I saw teh", " ", r)).toEqual({ length: 3, text: "the" });
    expect(correction("Teh", " ", r)).toEqual({ length: 3, text: "The" });
    expect(correction("so teh", ",", r)).toEqual({ length: 3, text: "the" });
    // Symbols count as words.
    expect(correction("Key (c)", " ", r)).toEqual({ length: 3, text: "©" });
    // Not while the word goes on, and not for words that aren't listed.
    expect(correction("teh", "n", r)).toBeNull();
    expect(correction("the", " ", r)).toBeNull();
  });

  it("follows the options and macOS's replacements, Key's list winning", () => {
    expect(correction("teh", " ", rules({ replaceText: false }))).toBeNull();
    const withMac = rules({ systemReplacements: true }, [{ from: "omw", to: "On my way!" }, { from: "teh", to: "TEH" }]);
    expect(correction("omw", " ", withMac)).toEqual({ length: 3, text: "On my way!" });
    expect(correction("teh", " ", withMac)?.text).toBe("the");
    expect(correction("omw", " ", rules({}, [{ from: "omw", to: "On my way!" }]))).toBeNull();
  });

  it("capitalizes the first word of a sentence when asked, not after abbreviations", () => {
    const r = rules({ capitalizeSentences: true });
    expect(correction("it works. then", " ", r)).toEqual({ length: 4, text: "Then" });
    expect(correction("then", " ", r)).toEqual({ length: 4, text: "Then" });
    expect(correction("see e.g. this", " ", r)).toBeNull();
    expect(correction("it works. then", " ", rules())).toBeNull();
  });
});

describe("the office engines' AutoCorrect", () => {
  it("reads both engines' lists", () => {
    expect(engineEntries({ entries: [{ from: "teh", to: "the", builtIn: true }] })).toEqual([{ from: "teh", to: "the" }]);
    expect(engineEntries({ entries: [["teh", "the"]] })).toEqual([{ from: "teh", to: "the" }]);
  });

  it("makes an engine's list Key's: its own extra entries go, Key's missing or different ones come", () => {
    const r = autoCorrectRules({ ...DEFAULT_SPELLING.autocorrect, entries: [{ from: "teh", to: "the" }, { from: "kx", to: "Key" }] });
    const docx = engineSteps("docx", [{ from: "teh", to: "the" }, { from: "adn", to: "and" }, { from: "kx", to: "KX" }], r);
    expect(docx[0]).toEqual({ id: "tools.autocorrect", params: { replaceText: true, capSentences: false } });
    expect(docx.slice(1)).toEqual([
      { id: "tools.autocorrect", params: { delete: "adn" } },
      { id: "tools.autocorrect", params: { add: { from: "kx", to: "Key" } } },
    ]);
    const pptx = engineSteps("pptx", [], r);
    expect(pptx.map((s) => s.params)).toEqual([{ on: true, sentenceCaps: false }, { add: ["teh", "the"] }, { add: ["kx", "Key"] }]);
    // Replace text off: the engine keeps no entries.
    const off = engineSteps("docx", [{ from: "teh", to: "the" }], autoCorrectRules({ ...DEFAULT_SPELLING.autocorrect, replaceText: false }));
    expect(off.slice(1)).toEqual([{ id: "tools.autocorrect", params: { delete: "teh" } }]);
  });
});

describe("Key's starting list", () => {
  it("is valid as Key keeps lists", () => {
    expect(cleanEntries(DEFAULT_AUTOCORRECT)).toHaveLength(DEFAULT_AUTOCORRECT.length);
  });
});
