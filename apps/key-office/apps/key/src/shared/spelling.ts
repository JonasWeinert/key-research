// Key's one spelling and AutoCorrect setup (docs/spelling.md), the parts the main process and
// every renderer share: the setting's shape, defaults and checks; the AutoCorrect rules as you
// type (notes, text fields, canvas text; the office engines get the same list); and how the office
// engines' own lists are made Key's.

/** Which spell checker spells Key's text. "browser": Chromium's (Key's default; on macOS it is
 *  NSSpellChecker in its automatic-language mode). "system": macOS's NSSpellChecker in each
 *  text's own language, with grammar, for the office editors' text. */
export type SpellingEngine = "browser" | "system";

export interface AutoCorrectEntry {
  from: string;
  to: string;
}

export interface AutoCorrectSetting {
  /** Replace text as you type with the list's entries. */
  replaceText: boolean;
  /** Capitalize the first letter of sentences. */
  capitalizeSentences: boolean;
  /** Also use the text replacements set in macOS's Keyboard settings. */
  systemReplacements: boolean;
  entries: AutoCorrectEntry[];
}

export interface SpellingSetting {
  engine: SpellingEngine;
  /** Check spelling as you type, everywhere (each document can still turn it off for itself). */
  checkAsYouType: boolean;
  /** Mark grammar as you type (the system engine; the browser's has none). */
  grammar: boolean;
  autocorrect: AutoCorrectSetting;
}

export const MAX_AUTOCORRECT_ENTRIES = 2000;
export const MAX_FROM = 64;
export const MAX_TO = 255;

/** Key's starting list: common English typing slips and a few symbols. */
export const DEFAULT_AUTOCORRECT: AutoCorrectEntry[] = [
  ["(c)", "©"], ["(r)", "®"], ["(tm)", "™"], ["->", "→"], ["<-", "←"], ["=>", "⇒"], ["...", "…"],
  ["abotu", "about"], ["acheive", "achieve"], ["accomodate", "accommodate"], ["adn", "and"], ["agian", "again"],
  ["alot", "a lot"], ["aswell", "as well"], ["becuase", "because"], ["beleive", "believe"], ["calender", "calendar"],
  ["cant", "can't"], ["comming", "coming"], ["commitee", "committee"], ["definately", "definitely"], ["didnt", "didn't"],
  ["doesnt", "doesn't"], ["dont", "don't"], ["enviroment", "environment"], ["existance", "existence"], ["foriegn", "foreign"],
  ["goverment", "government"], ["hte", "the"], ["i", "I"], ["im", "I'm"], ["independant", "independent"], ["isnt", "isn't"],
  ["occured", "occurred"], ["occurence", "occurrence"], ["peice", "piece"], ["persistant", "persistent"], ["recieve", "receive"],
  ["recieved", "received"], ["reccomend", "recommend"], ["seperate", "separate"], ["shoudl", "should"], ["teh", "the"],
  ["thier", "their"], ["tommorow", "tomorrow"], ["untill", "until"], ["wasnt", "wasn't"], ["wich", "which"], ["wierd", "weird"],
  ["wont", "won't"], ["woudl", "would"], ["yuo", "you"],
].map(([from, to]) => ({ from, to }));

export const DEFAULT_SPELLING: SpellingSetting = {
  engine: "browser",
  checkAsYouType: true,
  grammar: true,
  autocorrect: { replaceText: true, capitalizeSentences: false, systemReplacements: false, entries: DEFAULT_AUTOCORRECT },
};

const okEntry = (e: unknown): e is AutoCorrectEntry => {
  const v = e as AutoCorrectEntry;
  return (
    !!v &&
    typeof v.from === "string" &&
    typeof v.to === "string" &&
    v.from.trim().length > 0 &&
    [...v.from].length <= MAX_FROM &&
    !/\s/.test(v.from) &&
    [...v.to].length <= MAX_TO &&
    !/[\r\n]/.test(v.to)
  );
};

/** Entries as Key keeps them: valid ones, one per `from` (the last wins), in order. */
export function cleanEntries(list: unknown): AutoCorrectEntry[] {
  if (!Array.isArray(list)) return [];
  const byFrom = new Map<string, AutoCorrectEntry>();
  for (const e of list.filter(okEntry)) {
    byFrom.delete(e.from);
    byFrom.set(e.from, { from: e.from, to: e.to });
  }
  return [...byFrom.values()].slice(0, MAX_AUTOCORRECT_ENTRIES);
}

/** The setting as stored, with anything missing or broken put back to Key's defaults. */
export function sanitizeSpelling(input: unknown): SpellingSetting {
  const v = (input && typeof input === "object" ? input : {}) as Partial<SpellingSetting>;
  const ac = (v.autocorrect && typeof v.autocorrect === "object" ? v.autocorrect : {}) as Partial<AutoCorrectSetting>;
  return {
    engine: v.engine === "system" ? "system" : "browser",
    checkAsYouType: v.checkAsYouType !== false,
    grammar: v.grammar !== false,
    autocorrect: {
      replaceText: ac.replaceText !== false,
      capitalizeSentences: ac.capitalizeSentences === true,
      systemReplacements: ac.systemReplacements === true,
      entries: Array.isArray(ac.entries) ? cleanEntries(ac.entries) : DEFAULT_AUTOCORRECT,
    },
  };
}

/** A word Key's dictionary takes: one word, no spaces, at most 64 characters (the host's rule). */
export const dictionaryWord = (w: string) => {
  const t = w.trim();
  return t && !/\s/.test(t) && [...t].length <= 64 ? t : null;
};

// ── AutoCorrect as you type ────────────────────────────────────────────

/** What AutoCorrect applies: Key's list (and macOS's replacements, when on), by what they replace. */
export interface AutoCorrectRules {
  replaceText: boolean;
  capitalizeSentences: boolean;
  entries: Map<string, string>;
}

export function autoCorrectRules(setting: AutoCorrectSetting, system: AutoCorrectEntry[] = []): AutoCorrectRules {
  const entries = new Map<string, string>();
  if (setting.systemReplacements) for (const e of cleanEntries(system)) entries.set(e.from, e.to);
  // Key's own list wins over macOS's for the same text.
  for (const e of setting.entries) entries.set(e.from, e.to);
  return { replaceText: setting.replaceText, capitalizeSentences: setting.capitalizeSentences, entries };
}

/** A change AutoCorrect makes: `length` characters ending at the caret (before the character
 *  just typed) become `text`. */
export interface Correction {
  length: number;
  text: string;
}

/** Characters that end a word and trigger AutoCorrect, as in Word. */
export const WORD_END = /^[\s.,;:!?)\]}"'”’»]$/;

/** What to correct when `typed` (one character that ends a word) is typed after `before` (the
 *  text of the paragraph up to the caret). Null: nothing. */
export function correction(before: string, typed: string, rules: AutoCorrectRules): Correction | null {
  if (!WORD_END.test(typed)) return null;
  // The last "word": everything since the last space (entries like "(c)" or "->" count).
  const m = /(\S+)$/.exec(before);
  if (!m) return null;
  const token = m[1];
  if (rules.replaceText && rules.entries.size) {
    const exact = rules.entries.get(token);
    if (exact !== undefined && exact !== token) return { length: token.length, text: exact };
    // A word followed by punctuation already typed ("teh," → the entry for "teh").
    const word = /([\p{L}\p{N}'’]+)$/u.exec(token)?.[1];
    if (word && word !== token) {
      const to = rules.entries.get(word);
      if (to !== undefined) return { length: word.length, text: to };
    }
    if (exact === undefined && word === token) {
      // "Teh" corrects like "teh", keeping the capital ("The").
      const lower = token.toLowerCase();
      const to = lower !== token ? rules.entries.get(lower) : undefined;
      if (to !== undefined && /^\p{Lu}\p{Ll}*$/u.test(token)) return { length: token.length, text: to.charAt(0).toUpperCase() + to.slice(1) };
    }
  }
  if (rules.capitalizeSentences && /^\p{Ll}/u.test(token) && /^[\p{L}'’-]+$/u.test(token)) {
    const start = before.length - token.length;
    const head = before.slice(0, start);
    // A sentence starts at the start of the text or after ". ", "! ", "? ".
    if (start === 0 || /[.!?]["'”’)]*\s+$/u.test(head)) {
      // Not after an abbreviation such as "e.g." or "approx.".
      if (!/\b(e\.g|i\.e|etc|approx|vs|cf|al|fig|no|vol|pp)\.\s+$/i.test(head)) return { length: token.length, text: token.charAt(0).toUpperCase() + token.slice(1) };
    }
  }
  return null;
}

// ── The office engines' own AutoCorrect ─────────────────────────────────

/** The office engine a document is in: its AutoCorrect command differs. */
export type OfficeEngine = "docx" | "pptx";

/** An engine's AutoCorrect list as its command answers it (WordCraft: `{entries: [{from, to}]}`,
 *  DeckCraft: `{entries: [[from, to]]}`). */
export function engineEntries(value: unknown): AutoCorrectEntry[] {
  const list = (value as { entries?: unknown[] } | null)?.entries;
  if (!Array.isArray(list)) return [];
  return list
    .map((e) => (Array.isArray(e) ? { from: String(e[0] ?? ""), to: String(e[1] ?? "") } : { from: String((e as AutoCorrectEntry)?.from ?? ""), to: String((e as AutoCorrectEntry)?.to ?? "") }))
    .filter((e) => e.from);
}

/** The engine commands (`cmd.runSteps` steps) that make a document's engine use Key's list and
 *  options: its own entries that Key's list hasn't go, Key's that it lacks or has otherwise come. */
export function engineSteps(engine: OfficeEngine, current: AutoCorrectEntry[], rules: AutoCorrectRules): { id: string; params: Record<string, unknown> }[] {
  const id = engine === "docx" ? "tools.autocorrect" : "text.autocorrect";
  const wanted = rules.replaceText ? rules.entries : new Map<string, string>();
  const have = new Map(current.map((e) => [e.from, e.to]));
  const steps: { id: string; params: Record<string, unknown> }[] = [
    engine === "docx"
      ? { id, params: { replaceText: rules.replaceText, capSentences: rules.capitalizeSentences } }
      : { id, params: { on: rules.replaceText || rules.capitalizeSentences, sentenceCaps: rules.capitalizeSentences } },
  ];
  for (const from of have.keys()) if (!wanted.has(from)) steps.push({ id, params: engine === "docx" ? { delete: from } : { remove: from } });
  for (const [from, to] of wanted) if (have.get(from) !== to) steps.push({ id, params: { add: engine === "docx" ? { from, to } : [from, to] } });
  return steps;
}
