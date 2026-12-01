// org.key.literature's explanations, contributed to the shell's help registry (help-content.ts) when the
// package loads: hints, explanations and empty states its UI names by id. Typed for the shell
// through `ContributedHelp` (declaration merging), so a wrong id fails the typecheck.
import { contributeHelp, helpEntries, type HelpEntry } from "../../../apps/key-office/apps/key/src/renderer/help-content";

const { hint, explain, empty } = helpEntries;

export const LITERATURE_HELP = {
  "settings.services.connectors": explain(
    "Database connectors",
    [
      "A connector tells Key how to search one database, such as PubMed or EconStor. Key ships with a set of them and can download newer versions when a database changes how it answers.",
      "Updates are not signed yet. Key still checks every downloaded file against the update’s list and never installs an older update, but it cannot prove who published it. Signing comes later; nothing changes for you then.",
    ],
    { privacy: "Checking for updates downloads a small list from Key’s update address. Your searches are not sent." },
  ),
  "dbsearch.intro": hint("Search PubMed, Scopus, OpenAlex and other databases at once, with one query built from blocks."),
  "dbsearch.concepts": explain(
    "Building a search",
    [
      "Split your question into its main ideas, such as who (teenagers), what (mindfulness) and the outcome (anxiety). Each idea is a card: list every word authors use for it. A work needs one of them (OR), and must match every card (AND).",
      "The word between two items is a button: click it to choose AND (both), OR (either) or NOT (leave out). Groups can sit inside groups, like brackets: (health OR doctor) AND ((AI OR machine learning) NOT regression).",
      "The count on a card is what it finds alone. The narrowest card limits the search most: add synonyms there.",
    ],
    { example: "(teenager* OR adolescen*) AND (mindfulness OR meditation) NOT protocol", steps: ["Type a word and press Return or a comma", "Click AND / OR / NOT to change it", "⌘-click items, then Group, to bracket them", "Drag terms and groups between groups", "Text shows the same search as a line you can type"] },
  ),
  "dbsearch.term": explain(
    "Phrase, endings and fields",
    [
      "Phrase finds the words together and in order (“social capital”); All words finds them anywhere in the field.",
      "Any ending, written child*, also finds child, children and childhood. This is called truncation. Use it on the word stem, not on very short words.",
      "Search in decides where the words must appear. Title and abstract is the usual choice. Subject headings are labels indexers give each article, such as MeSH in PubMed: they find works whatever words the authors used.",
      "Near finds a phrase's words a few words apart (“school … attendance”), where the database supports it.",
    ],
  ),
  "dbsearch.exclude": explain("Leaving works out", ["Works that match any term here are removed from every database's results, for example protocols or animal studies.", "Use it sparingly: a word in an abstract can remove a relevant study."]),
  "dbsearch.translation": explain(
    "How each database runs the query",
    [
      "Each database has its own way of writing a search. Key writes your blocks in each one's syntax, shown here so you can check it, copy it into a protocol, or edit it by hand (marked Customised).",
      "Counts differ between databases because each covers different journals, and some search abstracts or subject headings that others lack. A warning says when a database cannot do something you asked, and what Key does instead.",
      "Counts are estimates asked a moment after you stop typing.",
    ],
  ),
  "dbsearch.databases": explain(
    "Choosing databases",
    [
      "A systematic search uses several databases, because none covers everything: PubMed for medicine, Scopus or Web of Science across fields, working-paper series for economics.",
      "Scopus and Web of Science need an API key from your institution, added in Key Settings › Services & API keys. Manual databases have no API: Key writes the query and opens their search page for you.",
      "Save a set you use often, and make it this library's default.",
    ],
  ),
  "dbsearch.progress": explain("While a search runs", ["Key asks each database in turn, a page at a time. Some limit how often they may be asked, so Key pauses between requests: this is normal and keeps your access working.", "Works found by more than one database are merged, so you screen each work once. Stop keeps what has arrived; Resume carries on."]),
  "dbsearch.provenance": explain("Where it was found", ["Each database that returned this work, with its id there, its position in that database's results and when it was fetched. This is the record a systematic review keeps."]),
  "dbsearch.report": explain(
    "The search report",
    [
      "A systematic review reports every database searched, the date, the exact query and how many records each gave. The PRISMA flow diagram starts from these numbers, and duplicates removed is its next box.",
      "Export it as Markdown for your methods section, CSV for a spreadsheet of the works, or JSON for the full log.",
    ],
  ),
  "dbsearch.saved": explain("Saved searches", ["A saved search keeps the query and databases. Run it again later to see what is new since the last run, for example before you submit a review."]),
  "dbsearch.sample": hint("Showing sample data: this build's library has no database search engine yet. Counts and works are made up."),
  "dbsearch.syntax": explain(
    "Writing a search as text",
    [
      "AND needs both words, OR either, NOT leaves out what follows. Brackets group: (health OR doctor) AND (AI OR ML). Without brackets AND goes first, so add them when you mix the two.",
      "Quotes keep words together: \"machine learning\". A star finds every ending: nurs* finds nurse, nurses, nursing. Words written side by side must all appear.",
      "Say where to look with a tag before a word or bracket: title:, abstract:, tiab: (title or abstract), keywords:, mesh: (subject headings), author:, journal:, year:2015-2024, type:review, lang:en.",
    ],
    { example: "tiab:(\"vaccine hesitancy\" OR vaccin*) AND (nurse* OR doctor*) NOT title:protocol" },
  ),
  "dbsearch.strategy": explain(
    "The search strategy",
    [
      "Reviews report the exact search run in each database, with the date and how many records it gave. This is that record, ready for a methods section or a PRISMA appendix.",
      "Some databases cannot run every search: no OR, no brackets, one word at a time. Key then sends several simpler queries, combines what they return and keeps only the works that match the whole search. The strategy lists those queries in order and says how the result was put together.",
      "Approximate means Key could not check a part, for example words in abstracts a database does not return. The JSON file can be imported to run the same search again.",
    ],
  ),
  "empty.dbsearch-saved": empty("No saved searches", "Saved searches keep a query and its databases, to run again later.", "Build a query and choose Save search."),
  "empty.dbsearch-results": empty("No search run yet", "Results of a database search show here, without duplicates.", "Build a query, choose databases and press Search."),

} satisfies Record<string, HelpEntry>;

type Entries = typeof LITERATURE_HELP;
declare module "../../../apps/key-office/apps/key/src/renderer/help-content" {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface ContributedHelp extends Entries {}
}

contributeHelp("org.key.literature", LITERATURE_HELP);
