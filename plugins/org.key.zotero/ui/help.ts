// org.key.zotero's explanations, contributed to the shell's help registry (help-content.ts) when the
// package loads: hints, explanations and empty states its UI names by id. Typed for the shell
// through `ContributedHelp` (declaration merging), so a wrong id fails the typecheck.
import { contributeHelp, helpEntries, type HelpEntry } from "../../../apps/key-office/apps/key/src/renderer/help-content";

const { hint, explain } = helpEntries;

export const ZOTERO_HELP = {
  "settings.zotero.intro": hint("Bring your Zotero library into Key once, or keep following it. Key changes nothing in Zotero unless you turn on sending changes back."),
  "zotero.import-vs-sync": explain(
    "Import or keep in sync?",
    [
      "Import copies what is in Zotero today into Key, once. Afterwards the two are separate: what you change in Zotero does not reach Key until you import again.",
      "Keep in sync follows Zotero from then on: items you add, edit, move or delete in Zotero follow into Key while both apps are open. It needs a small plugin, Key Sync, that Key installs into Zotero for you.",
      "Either way, Key only reads from Zotero unless you turn on Send changes back to Zotero. Where both apps changed the same item, Key keeps its own version and lists the conflict.",
    ],
  ),
  "zotero.write-back": explain(
    "Sending changes back to Zotero",
    [
      "With this on, the sync works both ways for items that came from Zotero: when you edit a field, the authors, the tags or the collections of such an item in Key, the Key Sync plugin writes the change into your Zotero library.",
      "What to send is your choice. Only what I edit by hand sends the fields and authors you typed yourself, with tags and collections. Everything that changes in Key also sends what Key updates on its own, such as a DOI or abstract it looked up.",
      "Only edits made after you turn it on are sent. What you changed in Key before stays as it is on both sides.",
      "Where both apps changed the same value, nothing is overwritten: each keeps its own and the item is listed under the sync’s conflicts. A value Zotero has no field for on that kind of item stays in Key only. Notes, files, annotations, new items and deletions are not sent to Zotero.",
    ],
  ),
  "zotero.this-workspace": explain(
    "A Zotero workspace or this one?",
    [
      "A workspace named Zotero keeps what comes from Zotero apart from your other work. That is how Key did it at first, and it stays like that if you set it up so.",
      "You can also bring Zotero’s items into this workspace, beside what is already here, and keep it in sync. Sources Key already has are matched, not added twice.",
      "Each workspace keeps its own Zotero set-up: what it covers, when it last synced and its conflicts.",
    ],
  ),
  "zotero.plugin": explain(
    "The Key Sync plugin",
    [
      "Key Sync is a small add-on for Zotero 7. It tells Key when something changes in your Zotero library, so Key can follow along without reading Zotero’s database directly.",
      "It only reads. You can remove it any time in Zotero under Tools, Plugins.",
    ],
    { privacy: "It talks only to Key on this Mac, never to the internet." },
  ),
  "zotero.bring": explain(
    "What to bring along",
    [
      "PDFs and other files are linked where Zotero keeps them, so no space is used twice. Notes become Markdown notes. PDF annotations become a note of quotes for each PDF.",
      "Zotero collections are recreated as Key collections. Library proxies copies your EZproxy or OpenAthens set-up for Key’s browser.",
    ],
  ),
  "zotero.scope": hint("Everything, chosen collections or chosen papers. You can change this later."),

} satisfies Record<string, HelpEntry>;

type Entries = typeof ZOTERO_HELP;
declare module "../../../apps/key-office/apps/key/src/renderer/help-content" {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface ContributedHelp extends Entries {}
}

contributeHelp("org.key.zotero", ZOTERO_HELP);
