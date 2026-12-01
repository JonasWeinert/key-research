// org.key.feeds's explanations, contributed to the shell's help registry (help-content.ts) when the
// package loads: hints, explanations and empty states its UI names by id. Typed for the shell
// through `ContributedHelp` (declaration merging), so a wrong id fails the typecheck.
import { contributeHelp, helpEntries, type HelpEntry } from "../../../apps/key-office/apps/key/src/renderer/help-content";

const { hint, explain, empty } = helpEntries;

export const FEEDS_HELP = {
  "feeds.what": explain(
    "What are feeds and alerts?",
    [
      "A feed (also called RSS) is a list a website publishes of its newest articles, for example a journal’s latest issue or an arXiv category. Key checks the feeds you follow and puts new items in your Inbox.",
      "Alerts work the same way for things Key can watch for you: new works by an author, in a journal or a topic, new results for a web search, and new works that cite a source.",
      "Key checks only while it is open, on the schedule you set for each, and never adds anything to your library until you say so.",
    ],
    { privacy: "Key asks each website or OpenAlex for its newest items. Nothing about your library is sent." },
  ),
  "feeds.kinds": explain(
    "Kinds of alerts",
    [
      "Journals, people and topics: new works, found in OpenAlex, a free catalogue of scholarly works. Search alerts: new results for words, in OpenAlex or PubMed. Citation alerts: new works that cite your sources.",
      "Feeds and listings: a journal’s own table of contents, an arXiv listing or a blog, read from the site itself.",
      "Search for any of them above, or press Follow on a person’s, journal’s or topic’s page.",
    ],
  ),
  "feeds.interval": hint("How often Key checks, while it is open. Once a day suits most journals."),
  "feeds.intro": hint("New articles from journals, people, topics and searches you follow arrive in your Inbox."),
  "feeds.follow-search": hint("Type a journal’s name, a person, a topic or any words. You can also paste a journal’s or blog’s web address."),
  "feeds.from-library": explain("Suggestions from your library", ["These are the journals, people and topics your library has the most sources from. Choose one to see what following it would bring."]),
  "feeds.journal-feed": hint("This journal publishes its own table of contents. It often lists new articles a few days before OpenAlex does."),
  "feeds.preview-empty": hint("Nothing new in the last year. Following it still works: new items will arrive when there are some."),
  "feeds.auto-collection": hint("New items also go into this collection on their own, as well as the Inbox. Off unless you choose one."),
  "feeds.citing": hint("New works that cite sources in a collection, or anywhere in your library."),
  "feeds.arxiv": hint("arXiv shares new preprints in each subject every weekday."),
  "feeds.opml": hint("Bring over the journals and blogs you follow in Feedly, NetNewsWire or another reader."),
  "feeds.when": hint("Key checks only while it is open, not while the Mac is offline or saving power. Nothing goes into your library unless you add it."),
  "feeds.problem.limited": hint("The site asked Key to slow down. Key waits and tries again on its own; nothing to do."),
  "feeds.problem.unreachable": hint("Key could not reach the site. Check that you are online; Key tries again later on its own."),
  "feeds.problem.gone": hint("The site no longer offers this feed. Remove it, and search for the journal by name to follow it again."),
  "feeds.problem.blocked": hint("The site refused Key. Some publishers block feed readers; follow the journal by name instead."),
  "feeds.problem.not-a-feed": hint("This address shows a web page, not a feed. Search for the journal by name, or paste its feed’s address."),
  "feeds.problem.nothing-to-follow": hint("There is nothing to look for yet, for example no sources with an OpenAlex record. Key tries again later."),
  "feeds.problem.other": hint("The last check failed. Try again; if it keeps failing, remove it and follow it again."),
  "feeds.opml-what": explain("OPML files", ["OPML is the file feed readers such as Feedly, NetNewsWire or Inoreader use to move a list of feeds. Export one from your old reader and import it here, or export Key’s list to use elsewhere."]),
  "feeds.keeping": hint("Old Inbox items are cleared after this long. Items you saved or added to the library always stay."),
  "empty.feeds": empty("Not following anything", "Journals, people, topics and searches you follow are listed here.", "Search above for a journal, a person or a topic to follow."),
  "empty.follow-results": empty("Nothing found", "No journal, person or topic matches these words.", "Try fewer words, or follow them as a search alert below."),

} satisfies Record<string, HelpEntry>;

type Entries = typeof FEEDS_HELP;
declare module "../../../apps/key-office/apps/key/src/renderer/help-content" {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface ContributedHelp extends Entries {}
}

contributeHelp("org.key.feeds", FEEDS_HELP);
