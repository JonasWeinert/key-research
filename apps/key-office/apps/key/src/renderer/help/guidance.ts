// What Key says on its own: the release notes (What's new), short tips, and the Start here list.
// The Help tab, the launcher's guidance column and the in-context cards all read these. A demo id
// names a scene in renderer/demos/scenes.ts.
import type { DemoId } from "../demos/Demo";

export interface NewItem {
  id: string;
  demo?: DemoId;
  title: string;
  body: string;
}
export interface Release {
  version: string;
  /** Day of the release, ISO. */
  date: string;
  items: NewItem[];
  /** Smaller changes, one line each. */
  more?: string[];
}

/** Newest first. The first item of the newest release leads What's new. */
export const RELEASES: Release[] = [
  {
    version: "0.1.0",
    date: "2026-12-06",
    items: [
      {
        id: "overleaf",
        demo: "overleaf",
        title: "Cite in Overleaf",
        body: "Choose Cite in an Overleaf project, in Key's browser or with the browser extension. Key inserts the \\cite command and adds the entry to the project's .bib file.",
      },
      {
        id: "libre",
        demo: "libre",
        title: "Key's citation finder in LibreOffice",
        body: "Insert Citation in Writer's Key menu opens the same finder as in Word. Choose the document's citation format from the same menu.",
      },
      {
        id: "edit-citation",
        demo: "word",
        title: "Edit a citation where it is",
        body: "Choose Insert Citation while the cursor is in a citation, in Word, LibreOffice, Overleaf or Google Docs. Key's finder opens with its works, so you can add, remove or change them. This works for Zotero's and EndNote's citations too.",
      },
    ],
    more: [
      "Key Cite for Word has its own Key tab on the ribbon and stays in Word's Normal template.",
      "Settings is one full-window view, with Key's and the workspace's pages in one sidebar.",
      "The Agent is a tab in the PDF and web reader panels.",
      "Databases can adopt shared types and make template rows for each new row.",
    ],
  },
];
export const currentRelease = RELEASES[0];

export interface Tip {
  id: string;
  demo: DemoId;
  text: string;
}
export const TIPS: Tip[] = [
  { id: "capture", demo: "capture", text: "Press ⌃⌥Space in any app to save a thought or a link from a small capture window." },
  { id: "cite", demo: "cite", text: "Type @ in a note to cite a source from your library." },
  { id: "search", demo: "search", text: "Press ⌘⇧F and search by meaning: Key also finds passages that use other words." },
  { id: "palette", demo: "palette", text: "Press ⌘K to run any command by name. Each row shows its shortcut." },
  { id: "highlight", demo: "highlight", text: "A note that quotes a highlight links back to the exact passage." },
];

/** The Start here list: what most people set up in their first week. `lesson` opens in Help. */
export interface StartItem {
  id: string;
  title: string;
  demo: DemoId;
  lesson: string;
}
export const START_HERE: StartItem[] = [
  { id: "add", title: "Add a source from its DOI or link", demo: "add", lesson: "add" },
  { id: "zotero", title: "Bring in your Zotero library", demo: "zotero", lesson: "zotero" },
  { id: "browser", title: "Connect your browser", demo: "fulltext", lesson: "fulltext" },
  { id: "word", title: "Cite in Word", demo: "word", lesson: "word" },
  { id: "highlight", title: "Highlight a passage and write a note", demo: "highlight", lesson: "highlight" },
  { id: "cite", title: "Cite in a note", demo: "cite", lesson: "cite" },
];

// What the person has seen and done, shared by every Key window of this app (same origin).
const KEY = "key.help.v1";
interface Seen {
  /** Release version whose What's new was shown. */
  release?: string;
  /** Start here items and lessons done. */
  done?: string[];
  /** In-context cards already shown. */
  cards?: string[];
  tip?: number;
}
export function readSeen(): Seen {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "{}") as Seen;
  } catch {
    return {};
  }
}
export function writeSeen(patch: Partial<Seen>) {
  const next = { ...readSeen(), ...patch };
  localStorage.setItem(KEY, JSON.stringify(next));
  window.dispatchEvent(new Event("key:help-seen"));
  return next;
}
export const markDone = (id: string) => {
  const done = new Set(readSeen().done ?? []);
  done.add(id);
  return writeSeen({ done: [...done] });
};
/** Whether What's new for the current release is still unread. */
export const releaseUnread = () => readSeen().release !== currentRelease.version;
