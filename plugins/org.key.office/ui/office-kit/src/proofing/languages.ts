// The proofing languages both editors offer: the host's list (`proof.languages`, the office kit's
// one list in Rust, with how each language is spelled) for the Language dialog, the few the
// Language menus offer at once, and the names the status bar and the menus show.
import { useEffect, useState } from "react";
import type { EditorController } from "../state/editor";

/** The language's name in the interface language (the tag itself when the runtime doesn't know it). */
export function languageName(tag: string): string {
  try {
    const names = new Intl.DisplayNames([typeof navigator !== "undefined" ? navigator.language : "en"], { type: "language" });
    return names.of(tag) ?? tag;
  } catch {
    return tag;
  }
}

/** Same language, or `a` is the bare language of region tag `b` (`en` / `en-US`). */
export const sameLanguage = (a: string, b: string) => a.toLowerCase() === b.toLowerCase() || (a.split("-").length === 1 && b.toLowerCase().startsWith(`${a.toLowerCase()}-`));

/** The Language menus' own rows (Review › Language), the same in both editors. */
export const QUICK_LANGUAGES = ["en-US", "en-GB", "de-DE", "fr-FR", "es-ES", "it-IT", "nl-NL", "pl-PL", "pt-BR"];

/** How text in a language is spelled. */
/** "browser": Chromium's checker spells every language (Key's default engine). */
export type LanguageCheck = "dictionary" | "system" | "browser" | "none";

export interface ProofLanguage {
  tag: string;
  check: LanguageCheck;
}

/** What the Language dialog says beside a language that isn't spelled with Key's dictionaries. */
export function checkNote(check: LanguageCheck | undefined): string {
  if (check === "system") return "macOS spelling";
  if (check === "none") return "Not checked";
  return "";
}

/** The host's list, once per client (it only changes when Language packs are installed). */
const lists = new WeakMap<object, Promise<ProofLanguage[]>>();

/** The proofing languages the host lists, `own` (a document's language) included. */
export async function proofLanguages(editor: EditorController, own?: string): Promise<ProofLanguage[]> {
  const key = editor.client as object;
  let list = lists.get(key);
  if (!list) {
    list = editor.client.run("proof.languages", { doc: editor.state.doc }).then((r) => (Array.isArray(r?.languages) ? r.languages : []));
    list.catch(() => lists.delete(key));
    lists.set(key, list);
  }
  const base = await list;
  if (!own || base.some((l) => sameLanguage(own, l.tag) || sameLanguage(l.tag, own))) return base;
  const [extra] = await editor.client
    .run("proof.languages", { doc: editor.state.doc, also: [own] })
    .then((r) => r.languages.filter((l) => l.tag === own))
    .catch(() => [] as ProofLanguage[]);
  return [...base, extra ?? { tag: own, check: "none" as const }];
}

/** [`proofLanguages`] in a component: null until the host answers (or when it can't). */
export function useProofLanguages(editor: EditorController, own?: string): ProofLanguage[] | null {
  const [list, setList] = useState<ProofLanguage[] | null>(null);
  useEffect(() => {
    let live = true;
    proofLanguages(editor, own).then(
      (l) => live && setList(l.length ? l : null),
      () => live && setList(null),
    );
    return () => {
      live = false;
    };
  }, [editor, own]);
  return list;
}

/** The status bar's and the menus' name for a language ("Language" when none is known). */
export const languageLabel = (tag: string | null | undefined) => (tag ? languageName(tag) : "Language");
