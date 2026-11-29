// The proofing rows both editors' context menus start with when the right-click is over a marked
// word, and Review › Language's menu: the same rows, labels and order in Word and PowerPoint. Each
// editor says what its rows run (`ProofActions`, `LanguageCommands`); the rows are built here.
import { dialog, dialogFor, item, sep, type MenuItem } from "../ribbon/model";
import type { EditorController, EditorSnapshot } from "../state/editor";
import { languageName, QUICK_LANGUAGES, sameLanguage } from "./languages";

/** A word the menu is about: a spelling mistake, or a grammar issue with its rule's message. */
export interface ProofIssue {
  kind: "spelling" | "grammar" | string;
  message?: string;
  /** A grammar rule's own fixes (shown at once; a spelling mistake's come from `suggestions`). */
  suggestions?: string[];
}

/** A mark's corrections: still coming, or known. */
export type Suggestions = string[] | "checking";

/** The most corrections a context menu lists (Word and PowerPoint show a handful). */
export const MAX_MENU_SUGGESTIONS = 6;

/** What the proofing rows show, before they become menu items. */
export interface ProofRows {
  heading: string;
  suggestions: Suggestions;
  /** Ignore All and Add to Dictionary (spelling only, as Word and PowerPoint offer them). */
  dictionary: boolean;
}

export function proofRows(issue: ProofIssue, suggestions: Suggestions): ProofRows {
  const spelling = issue.kind !== "grammar";
  const list: Suggestions = !spelling && issue.suggestions?.length ? issue.suggestions : suggestions;
  return {
    heading: spelling ? "Possible spelling mistake" : issue.message || "Possible grammar issue",
    suggestions: list === "checking" ? "checking" : list.slice(0, MAX_MENU_SUGGESTIONS),
    dictionary: spelling,
  };
}

/** What an editor's proofing rows run. */
export interface ProofActions {
  replace(editor: EditorController, text: string): void;
  ignoreAll(editor: EditorController): void;
  addToDictionary(editor: EditorController): void;
}

/** The command id each row reports (the ribbon's command search and keytips read them). */
export const PROOF_ROW_COMMANDS = { replace: "review.applySuggestion", ignoreAll: "review.ignoreAll", addToDictionary: "review.addToDictionary", check: "review.spelling" } as const;

/** The proofing rows: the heading, the corrections, Ignore All, Add to Dictionary, Spelling &
 *  Grammar… (the pane, as F7 opens it), and a separator before the editor's own rows. */
export function proofMenuItems(issue: ProofIssue, suggestions: Suggestions, actions: ProofActions): MenuItem[] {
  const rows = proofRows(issue, suggestions);
  const out: MenuItem[] = [{ kind: "heading", label: rows.heading }];
  if (rows.suggestions === "checking") out.push({ kind: "heading", label: "Checking…" });
  else if (!rows.suggestions.length) out.push({ kind: "heading", label: "(no suggestions)" });
  else for (const s of rows.suggestions) out.push({ cmd: PROOF_ROW_COMMANDS.replace, label: s, action: (editor) => actions.replace(editor, s) });
  if (rows.dictionary)
    out.push(
      { cmd: PROOF_ROW_COMMANDS.ignoreAll, label: "Ignore All", action: (editor) => actions.ignoreAll(editor) },
      { cmd: PROOF_ROW_COMMANDS.addToDictionary, label: "Add to Dictionary", action: (editor) => actions.addToDictionary(editor) },
    );
  out.push(item(PROOF_ROW_COMMANDS.check, "Spelling & Grammar…", undefined, { icon: "spelling" }), sep);
  return out;
}

/** How an editor's Language menu marks text. */
export interface LanguageCommands {
  /** The command that marks the selection: `{lang}` or `{noProof: true}`. */
  mark: string;
  /** The engine's own command for all text, when it has one (the rows stand for it). */
  all?: string;
  /** The engine's own command for the dictionary, when it has one. */
  dictionary?: string;
  /** Rows only this editor has, after the shared ones (Word: Language Preferences…). */
  extra?: MenuItem[];
}

/** Review › Language: the quick languages (the selection's checked), Do Not Check Spelling or
 *  Grammar, Set Proofing Language…, Set for All Text… (the Language dialog on the whole) and
 *  Custom Dictionary…. */
export function languageMenuItems(commands: LanguageCommands): MenuItem[] {
  const isLang = (tag: string) => (s: EditorSnapshot) => !!s.format.lang && sameLanguage(s.format.lang, tag);
  return [
    ...QUICK_LANGUAGES.map((tag) => item(commands.mark, languageName(tag), { lang: tag }, { checked: isLang(tag) })),
    sep,
    item(commands.mark, "Do Not Check Spelling or Grammar", { noProof: true }, { checked: (s) => s.format.extra?.noProof === true }),
    dialog("language", "Set Proofing Language…", {}, { icon: "language" }),
    commands.all ? dialogFor(commands.all, "language", "Set for All Text…", { scope: "all" }) : dialog("language", "Set for All Text…", { scope: "all" }),
    commands.dictionary ? dialogFor(commands.dictionary, "dictionary", "Custom Dictionary…") : dialog("dictionary", "Custom Dictionary…"),
    ...(commands.extra?.length ? [sep, ...commands.extra] : []),
  ];
}
