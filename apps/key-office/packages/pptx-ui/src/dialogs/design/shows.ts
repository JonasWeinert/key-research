// The deck's custom shows. The engine keeps them (`show.customShow` writes them) but no query lists
// them yet: `document.inspect`'s `customShows` is read when the back-end gives it; until then the
// list is what this window made or changed, plus the show Set Up Slide Show plays.
import { arr, num, obj, query, str } from "@key/office-kit/dialogs/engine";
import type { EditorController } from "@key/office-kit/state/editor";

export interface CustomShow {
  name: string;
  /** Slide indices in show order; null when only the name is known. */
  slides: number[] | null;
}

const made = new WeakMap<EditorController, Map<string, number[] | null>>();
const memo = (editor: EditorController) => {
  let m = made.get(editor);
  if (!m) made.set(editor, (m = new Map()));
  return m;
};

/** Every custom show known, and whether that is all of them (the back-end listed them). */
export async function customShows(editor: EditorController): Promise<{ shows: CustomShow[]; complete: boolean }> {
  const inspect = obj(await query(editor, "document.inspect").catch(() => ({})));
  if (Array.isArray(inspect.customShows)) {
    const shows = arr(inspect.customShows).map(obj).map((s) => ({ name: str(s.name), slides: arr(s.slides).map((x) => num(x)).filter((x): x is number => x !== null) }));
    return { shows: shows.filter((s) => s.name), complete: true };
  }
  const m = new Map(memo(editor));
  const playing = str(obj(await query(editor, "show.setup", {}).catch(() => ({}))).customShow);
  if (playing && !m.has(playing)) m.set(playing, null);
  return { shows: [...m].map(([name, slides]) => ({ name, slides })), complete: false };
}

/** Records a show `show.customShow` just wrote (for the list until the back-end gives one). */
export function noteShow(editor: EditorController, name: string, slides: number[]): void {
  memo(editor).set(name, slides);
}
/** Forgets a show `show.customShow {name, delete}` removed. */
export function forgetShow(editor: EditorController, name: string): void {
  memo(editor).delete(name);
}
