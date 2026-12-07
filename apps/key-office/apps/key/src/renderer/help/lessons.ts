// The Help tab's lessons and guides. A lesson is one task: a summary, a demo whose captions are
// its numbered steps (renderer/demos/scenes.ts), and where it belongs: `when` is a when-condition
// (contributions/when.ts) over the place the person is looking at (`section`: the focused tab's
// content section or view kind, `view`: a contributed view's id), the way menu contributions
// declare theirs. The status bar's Help button shows the lessons whose `when` holds.
// `place` and `anchor` are what "Show me in my library" opens and the real control it points at.
// Every sentence here describes what Key does today; check the code before changing one.
import type { DemoId } from "../demos/Demo";
import { evalWhen, type WhenContext } from "../contributions/when";
import { START_HERE } from "./guidance";

export type LessonGroup = "Collect" | "Cite" | "Read" | "Find";
export interface Lesson {
  id: string;
  title: string;
  summary: string;
  demo: DemoId;
  group: LessonGroup;
  /** Where the lesson belongs (see above). */
  when?: string;
  /** Shortcuts worth knowing: label and keys. */
  keys?: [string, string][];
  /** A sentence or two beside the steps: a variation or a setting. */
  note?: string;
  /** What Show me opens first (a content section of the window's workspace). */
  place?: string;
  /** The real control Show me points at, when the window has one. */
  anchor?: string;
  keywords?: string;
}

const ADD = ".kx-add > .kx-button-primary";

export const LESSONS: Lesson[] = [
  {
    id: "add",
    title: "Add a source from its DOI or link",
    summary: "Choose Add in your library and paste a DOI, a PubMed or arXiv ID, an ISBN or an article link. Key looks up the title, authors, journal and year. You can paste several at once, or drop PDFs on the library.",
    demo: "add",
    group: "Collect",
    when: "section == 'sources' || section == 'home'",
    note: "Key can also look for an open-access PDF while it adds a source: turn on Find its PDF. It is off until you turn it on.",
    place: "sources",
    anchor: ADD,
    keywords: "add doi pmid arxiv isbn link url import drop pdf new source",
  },
  {
    id: "zotero",
    title: "Bring in your Zotero library",
    summary: "Choose Import from Zotero in the Add menu. Key copies your items, collections, tags and notes, turns PDF annotations into notes, and links to the files where Zotero keeps them. Importing does not change your Zotero library.",
    demo: "zotero",
    group: "Collect",
    when: "section == 'sources' || section == 'home'",
    note: "Choose Keep in sync to follow later changes made in Zotero; Key installs its Key Sync plugin in Zotero for this. Turn on Send changes back to Zotero to send your edits to fields, authors, tags and collections the other way.",
    place: "sources",
    anchor: ".kx-add summary",
    keywords: "zotero import sync migrate reference manager library",
  },
  {
    id: "endnote",
    title: "Follow an EndNote library",
    summary: "In the Add sheet, choose EndNote and pick your library file. Import once copies the references. Keep following reads the file again when it changes, so references you add in EndNote appear in Key. Key never changes your EndNote library.",
    demo: "endnote",
    group: "Collect",
    when: "section == 'sources'",
    place: "sources",
    anchor: ADD,
    keywords: "endnote enl import follow reference manager",
  },
  {
    id: "fulltext",
    title: "Connect your browser to find PDFs",
    summary: "Find PDF looks for a free, legal copy first. If there is none, Key opens the article in a background tab of your browser, where you are signed in to your library, and attaches the PDF to the source. Connect your browser in Settings › Library access.",
    demo: "fulltext",
    group: "Collect",
    when: "section == 'sources' || section == 'source' || section == 'pdf'",
    note: "Without the browser extension, Key opens the publisher's page in its own browser instead, where you can sign in.",
    place: "sources",
    keywords: "find pdf full text browser extension library access proxy institution sign in connect",
  },
  {
    id: "browser",
    title: "Save from your browser",
    summary: "With Key's browser extension, click Key in the toolbar on an article, a page or a video. Check the details in the panel and click Save. With Capture full text on, Key saves the PDF too, or the page when there is no PDF.",
    demo: "browser",
    group: "Collect",
    when: "section == 'web' || section == 'webpage'",
    keys: [["Save to Key", "⌘⇧S"]],
    keywords: "browser extension save page chrome safari firefox web clipper",
  },
  {
    id: "capture",
    title: "Capture a thought or a link",
    summary: "Press ⌃⌥Space in any app to open a small capture window. Type a thought or paste a link, then press ⌘Return. A link is saved as a web page in your Inbox collection; anything else becomes a note.",
    demo: "capture",
    group: "Collect",
    when: "section == 'home' || section == 'note'",
    keys: [["Quick capture", "⌃⌥Space"], ["Save", "⌘↩"]],
    keywords: "quick capture note link shortcut menu bar",
  },
  {
    id: "follow",
    title: "Follow authors, journals and searches",
    summary: "Choose Follow something… in the Inbox to follow a person, a journal, a topic, a search or a feed. New works appear in your Inbox. Choose Add to library, or press a, to keep one; Later and Done take it off the list.",
    demo: "follow",
    group: "Collect",
    when: "section == 'inbox'",
    keys: [["Add to library", "a"], ["Later", "s"], ["Done", "e"], ["Next and previous", "j k"]],
    place: "inbox",
    anchor: '[data-sidebar-section="inbox"]',
    keywords: "follow inbox alerts feeds rss new papers author journal",
  },
  {
    id: "highlight",
    title: "Highlight a passage and keep a note",
    summary: "Select text in a PDF and choose a colour: Key saves the highlight with its page. Choose Add to note to quote the passage in the source's note, with the page number and a link back to the passage.",
    demo: "highlight",
    group: "Read",
    when: "section == 'pdf' || section == 'source'",
    keywords: "highlight annotate pdf colour note quote reading",
  },
  {
    id: "cite",
    title: "Cite in a note",
    summary: "In a note, type @ and a few letters of a title or an author, then choose the source from your library. Type a page after it, as in smith p. 12, to cite that page. A Bibliography block lists the works the note cites.",
    demo: "cite",
    group: "Cite",
    when: "section == 'note'",
    keys: [["Cite sources", "⌃⌘C"], ["Copy reference", "⌘⇧C"], ["Copy in-text citation", "⌘⇧A"]],
    note: "Add the Bibliography block from the / menu. Its header has the note's citation style: change it, and Key formats every citation and the list again.",
    keywords: "cite citation note @ mention bibliography references style csl apa",
  },
  {
    id: "word",
    title: "Cite in Word",
    summary: "With Key Cite for Word, choose Insert Citation on the Key tab of Word's ribbon. Key's citation finder opens over Word: choose the source and, if you need one, a page. Bibliography inserts the reference list, and Refresh updates the citations after changes.",
    demo: "word",
    group: "Cite",
    when: "section == 'document'",
    note: "Choose Insert Citation while the cursor is in a citation to change its works. This works for Zotero's and EndNote's citations too.",
    keywords: "word microsoft docx cite add-in ribbon bibliography",
  },
  {
    id: "libre",
    title: "Cite in LibreOffice",
    summary: "In Writer, choose Insert Citation… in the Key menu. Key's citation finder opens over the document; choose the source. Citation Format… in the same menu sets whether the document uses Key's or Zotero's citations.",
    demo: "libre",
    group: "Cite",
    when: "section == 'document'",
    keywords: "libreoffice writer odt cite extension",
  },
  {
    id: "overleaf",
    title: "Cite in Overleaf",
    summary: "In a linked Overleaf project in Key's browser, choose Cite in the browser bar; in your own browser, use Cite with Key from the extension. Key writes the \\cite command at the cursor and adds the BibTeX entry to the project's .bib file.",
    demo: "overleaf",
    group: "Cite",
    when: "section == 'web'",
    keys: [["Cite with Key in the browser", "⌘⇧K"]],
    note: "If Key cannot write to the .bib file, it copies the entry to the clipboard so you can paste it.",
    keywords: "overleaf latex tex bibtex cite bib",
  },
  {
    id: "search",
    title: "Search by meaning",
    summary: "Press ⌘⇧F to search notes, sources, highlights, canvases and pages, including the full text of your PDFs. With the on-device search model, Key also finds passages that say the same thing in other words. Open a result to go to its page.",
    demo: "search",
    group: "Find",
    when: "section == 'search' || section == 'sources' || section == 'highlights'",
    keys: [["Search everything", "⌘⇧F"]],
    place: "sources",
    anchor: ".kx-search-row",
    keywords: "search find full text semantic meaning model passages",
  },
  {
    id: "palette",
    title: "Run any command from the keyboard",
    summary: "Press ⌘K to open Commands and type what you want to do. Each row shows its shortcut, so you learn the ones you use often. ⌘P opens a note, source or canvas by its name.",
    demo: "palette",
    group: "Find",
    when: "section == 'home'",
    keys: [["Commands", "⌘K"], ["Open quickly", "⌘P"], ["Keyboard shortcuts", "⌘/"]],
    keywords: "palette commands keyboard shortcuts open quickly",
  },
];
export const lesson = (id: string | undefined) => LESSONS.find((l) => l.id === id);
export const START_IDS = START_HERE.map((s) => s.lesson);

export interface GuidePart {
  short: string;
  title: string;
  lesson: string;
  body: string[];
  note?: [string, string];
  have: string;
}
export interface Guide {
  id: string;
  title: string;
  lede: string;
  minutes: number;
  ends: string[];
  parts: GuidePart[];
}

export const GUIDES: Guide[] = [
  {
    id: "chapter",
    title: "From reading to a cited chapter",
    lede: "The whole path once: add a paper, read it and keep what matters, cite it in a note, then in your chapter in Word. Each part takes a minute or two and builds on the one before.",
    minutes: 8,
    ends: ["A paper in your library with its details filled in", "A highlighted passage quoted in the source's note", "A note that cites the paper at the right page", "A chapter in Word with the citation and its reference list"],
    parts: [
      {
        short: "Add",
        title: "Add the paper",
        lesson: "add",
        body: ["Start with what you have: a DOI from a reference list, a link from a colleague or a PDF in your Downloads folder. Key takes any of them from the same Add button.", "From a DOI or a link, Key looks up the title, authors, journal and year. If you drop a PDF on the library instead, Key adds it as a source."],
        note: ["Already have a library?", "You do not need to add papers one by one. Zotero and EndNote libraries come in whole: see the guide Starting from a Zotero library."],
        have: "The paper in your library.",
      },
      {
        short: "Read",
        title: "Read it and mark what matters",
        lesson: "highlight",
        body: ["Open the paper and read as you normally would. When a sentence matters, select it and choose a colour. The highlight is saved with its page.", "Add to note quotes the passage in the source's note, with its page number and a link back. Write a line under the quote while the thought is fresh: why the passage matters to you."],
        have: "A highlight, and a note that quotes it and links back to the page.",
      },
      {
        short: "Note",
        title: "Cite it in a note",
        lesson: "cite",
        body: ["Notes are where an argument takes shape before it goes into a chapter. Type @ and a few letters, and Key lists the matching sources in your library.", "Add a Bibliography block, and the note keeps its own reference list in the style you choose."],
        have: "A note that cites the paper, with a reference list.",
      },
      {
        short: "Write",
        title: "Cite it in your chapter",
        lesson: "word",
        body: ["In Word, Key Cite adds a Key tab to the ribbon. Insert Citation opens the same finder you know from Key, over your document.", "Key formats the citation and the reference list in the document's citation style. Refresh updates the citations and the list after changes."],
        note: ["Writing in LibreOffice or Overleaf?", "Writer has a Key menu with the same Insert Citation, and Overleaf projects have a Cite button. Each has its own lesson."],
        have: "A cited sentence in your chapter, and a reference list that follows your citations.",
      },
      {
        short: "Find",
        title: "Find it again later",
        lesson: "search",
        body: ["In a few months you will remember roughly what a passage said, not where it was. Search with that.", "Search covers your notes, sources, highlights and the full text of your PDFs. With the on-device search model, it also finds passages that make the same point in other words."],
        have: "The passage, the note and the citation, one search away.",
      },
    ],
  },
  {
    id: "zotero",
    title: "Starting from a Zotero library",
    lede: "Bring your Zotero library into Key, keep both in step while you decide, and carry on collecting and citing from Key. Nothing here changes your Zotero library unless you ask for it.",
    minutes: 6,
    ends: ["Your Zotero items, collections, tags and notes in Key", "A choice between importing once and keeping in sync", "Your browser connected, so Key can fetch PDFs through your library", "Citations in Word from Key, including the ones Zotero made"],
    parts: [
      {
        short: "Import",
        title: "Import the library",
        lesson: "zotero",
        body: ["Choose Import from Zotero in the Add menu. Key copies your items, collections, tags and notes, turns PDF annotations into notes, and links to your files where Zotero keeps them, so they take no extra space.", "Import once copies the library as it is today. Keep in sync follows later changes made in Zotero, through the Key Sync plugin that Key installs in Zotero."],
        note: ["Two-way, if you want it", "Turn on Send changes back to Zotero to send your edits to fields, authors, tags and collections to Zotero. Notes, files and new items stay in Key."],
        have: "Your Zotero library in Key, with Zotero unchanged.",
      },
      {
        short: "PDFs",
        title: "Connect your browser",
        lesson: "fulltext",
        body: ["Some items come without a PDF. Find PDF looks for a free, legal copy first.", "For articles your library pays for, connect your browser in Settings › Library access. Key then opens the article in a background tab, where you are already signed in, and attaches the PDF."],
        have: "PDFs for the items that had none.",
      },
      {
        short: "Collect",
        title: "Keep collecting from the browser",
        lesson: "browser",
        body: ["The extension does the job of Zotero's connector: on an article, click Key in the toolbar, check the details and save.", "With Capture full text on, Key saves the PDF as well, or the page when there is no PDF."],
        have: "New sources arriving in Key straight from the browser.",
      },
      {
        short: "Cite",
        title: "Cite in Word",
        lesson: "word",
        body: ["Key Cite for Word inserts citations from your Key library.", "Put the cursor in a citation Zotero made and choose Insert Citation: Key's finder opens with its works, matched with your library, so you can change them."],
        have: "Word documents you can keep writing in Key.",
      },
    ],
  },
  {
    id: "keeping-up",
    title: "Keeping up with new work",
    lede: "Let new papers come to you, save passing thoughts without breaking your stride, and find all of it again later.",
    minutes: 4,
    ends: ["Follows that fill your Inbox with new work", "A shortcut that saves a thought or a link from any app", "One search over everything you kept"],
    parts: [
      {
        short: "Follow",
        title: "Follow authors, journals and searches",
        lesson: "follow",
        body: ["Choose Follow something… in the Inbox and type a person, a journal, a topic or a search. Key checks for new works and puts them in your Inbox.", "Go through the Inbox with the keyboard: a adds a work to your library, s keeps it for later and e marks it done."],
        have: "An Inbox that fills itself.",
      },
      {
        short: "Capture",
        title: "Capture as you go",
        lesson: "capture",
        body: ["Ideas and links turn up in the middle of other work. Press ⌃⌥Space in any app, type or paste, and press ⌘Return.", "A link is saved as a web page in your Inbox collection. Anything else becomes a note, named after its first line."],
        have: "Thoughts and links saved without leaving what you were doing.",
      },
      {
        short: "Find",
        title: "Find it again",
        lesson: "search",
        body: ["Search covers what you followed, captured and read, including the full text of your PDFs.", "Open a result to go straight to its page."],
        have: "Everything you kept, one search away.",
      },
    ],
  },
];
export const guide = (id: string | undefined) => GUIDES.find((g) => g.id === id);

/** The place the person is looking at, as lessons' `when` reads it. */
export interface HelpPlace {
  section: string;
  view?: string;
}
export const placeContext = (place: HelpPlace): WhenContext => ({ section: place.section, view: place.view ?? null });

/** The lessons whose `when` holds where the person is. */
export function lessonsHere(place: HelpPlace): Lesson[] {
  const cx = placeContext(place);
  return LESSONS.filter((l) => {
    try {
      return !!l.when && evalWhen(l.when, cx);
    } catch {
      return false;
    }
  });
}
/** The lessons that belong where the person is (Start here's open ones when none does). */
export function lessonsFor(place: HelpPlace, done: readonly string[] = []): Lesson[] {
  const here = lessonsHere(place);
  if (here.length) return here;
  const open = START_IDS.filter((id) => !done.includes(id)).map(lesson).filter((l): l is Lesson => !!l);
  return (open.length ? open : START_IDS.map(lesson).filter((l): l is Lesson => !!l)).slice(0, 3);
}
