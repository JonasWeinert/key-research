// The renderer's side of Key's one spelling and AutoCorrect service (main/spelling.ts): the
// setting, Key's dictionary, Ignore All, and the AutoCorrect rules every editor in the page
// applies as you type (notes, text fields, canvas text). The office editors get the same list
// in their engines (office/autocorrect-sync.ts).
import { autoCorrectRules, DEFAULT_SPELLING, type AutoCorrectEntry, type AutoCorrectRules, type SpellingSetting } from "../../shared/spelling";

type SpellingBridge = {
  spelling?(action: string, payload?: unknown): Promise<unknown>;
  on?(event: string, callback: (value: unknown) => void): () => void;
};
const bridge = (): SpellingBridge | undefined => (typeof window !== "undefined" ? (window as unknown as { key?: SpellingBridge }).key : undefined);

export const spellingAvailable = () => !!bridge()?.spelling;

async function call<T>(action: string, payload?: unknown): Promise<T> {
  const b = bridge();
  if (!b?.spelling) throw Error("Spelling settings are only in Key's app");
  return (await b.spelling(action, payload)) as T;
}

export const getSpelling = () => call<SpellingSetting>("get");
export const setSpelling = (patch: Partial<SpellingSetting>) => call<SpellingSetting>("set", patch);
export const dictionary = (change: { add?: string[]; remove?: string[] } = {}) => call<{ words: string[]; file: string }>("dictionary", change);
export const ignoreAll = (word: string) => call<void>("ignore", { word });
export const ignoredWords = () => call<string[]>("ignored");
export const systemReplacements = () => call<AutoCorrectEntry[]>("replacements");

/** What changed (main's `spelling-changed`): the setting, the dictionary, Ignore All. */
export type SpellingChange = { setting?: SpellingSetting; dictionary?: true; ignored?: true };

export function onSpellingChanged(listener: (change: SpellingChange) => void): () => void {
  return bridge()?.on?.("spelling-changed", (v) => listener((v ?? {}) as SpellingChange)) ?? (() => {});
}

// ── AutoCorrect rules, kept current ──────────────────────────────────────

let setting: SpellingSetting | null = null;
let rules: AutoCorrectRules | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

async function load(next?: SpellingSetting) {
  setting = next ?? (await getSpelling());
  const system = setting.autocorrect.systemReplacements ? await systemReplacements().catch(() => []) : [];
  rules = autoCorrectRules(setting.autocorrect, system);
  for (const l of listeners) l();
}

/** The AutoCorrect rules now (null until first loaded, or outside Key's app). Starts loading
 *  them, and follows Settings from then on. */
export function currentRules(): AutoCorrectRules | null {
  if (!loading && spellingAvailable()) {
    loading = load().catch(() => {
      rules = autoCorrectRules(DEFAULT_SPELLING.autocorrect);
    });
    onSpellingChanged((c) => c.setting && void load(c.setting).catch(() => undefined));
  }
  return rules;
}

/** The setting as last loaded (null before). */
export const currentSetting = () => setting;

/** Called when the rules change (after the first load, and after Settings changes them). */
export function onRulesChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Tests: rules without the app. */
export function setRulesForTests(next: AutoCorrectRules | null) {
  rules = next;
  loading = next ? Promise.resolve() : null;
}

/** Opens Key Settings at Spelling & AutoCorrect. */
export const openSpellingSettings = () => window.dispatchEvent(new CustomEvent("key:open-settings-section", { detail: { window: "app", section: "spelling" } }));
