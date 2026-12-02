// Insert › Symbol › More Symbols… (`symbol`) and its Special Characters page (`specialCharacters`),
// the office kit's body bound to Word: the font's characters (`font.chars`) with the font box, Word's
// special characters, and Insert running `insert.symbol {char, font?}` (or the special character's
// own command). Opened from another dialog (Define New Bullet → Symbol…) with `onResult`, OK hands
// back `{char, font}` instead.
import { registerSymbolDialog, rememberRecent, type SpecialCharacter, type SymbolBinding } from "@key/office-kit/dialogs/shared/symbol";
import { docxRegistry, type EditorController } from "../../state/editor";
import { arr, query, str } from "../shared";
import { formatState, loadPref, savePref } from "./insert-util";

export { SUBSETS, subsetOf, shortcutText, type RecentSymbol } from "@key/office-kit/dialogs/shared/symbol";

/** Name, character, and the command that inserts it (else `insert.symbol`). */
export const SPECIAL: SpecialCharacter[] = [
  ["Em Dash", "—", null],
  ["En Dash", "–", null],
  ["Nonbreaking Hyphen", "‑", "text.nbHyphen"],
  ["Optional Hyphen", "­", "text.optionalHyphen"],
  ["Em Space", " ", null],
  ["En Space", " ", null],
  ["1/4 Em Space", " ", null],
  ["Nonbreaking Space", " ", "text.nbsp"],
  ["Copyright", "©", null],
  ["Registered", "®", null],
  ["Trademark", "™", null],
  ["Section Mark", "§", null],
  ["Paragraph Mark", "¶", null],
  ["Ellipsis", "…", null],
  ["Single Opening Quote", "‘", null],
  ["Single Closing Quote", "’", null],
  ["Double Opening Quote", "“", null],
  ["Double Closing Quote", "”", null],
  ["No-Width Optional Break", "​", null],
  ["No-Width Non Break", "⁠", null],
];

const prefs = { load: loadPref, save: savePref };

export function rememberSymbol(ch: string, font: string): void {
  rememberRecent(prefs, ch, font);
}

export const docxSymbolBinding: SymbolBinding = {
  /** Font families for the font box (`query.fonts`), sorted. */
  fonts: async (editor: EditorController) => [...new Set((await editor.client.run("query.fonts", {})).map((f) => f.family))].sort((a, b) => a.localeCompare(b)),
  textFont: async (editor) => str((await formatState(editor)).font),
  chars: async (editor, family) => arr(await query(editor, "font.chars", { family })).filter((n): n is number => typeof n === "number"),
  special: SPECIAL,
  insert: async (editor, char, font) => void (await editor.run("insert.symbol", font ? { char, font } : { char })),
  prefs,
};

registerSymbolDialog(docxRegistry, "symbol", docxSymbolBinding, "specialCharacters");
