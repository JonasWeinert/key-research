// org.key.fill's explanations, contributed to the shell's help registry (help-content.ts) when the
// package loads: hints, explanations and empty states its UI names by id. Typed for the shell
// through `ContributedHelp` (declaration merging), so a wrong id fails the typecheck.
import { contributeHelp, helpEntries, type HelpEntry } from "../../../apps/key-office/apps/key/src/renderer/help-content";

const { hint, explain } = helpEntries;

export const FILL_HELP = {
  "fill.intro": hint("Fill a property on many sources at once, from an AI model or a rule. You review every value before it is saved."),
  "fill.what": explain(
    "What to fill",
    [
      "Pick a starter recipe, such as a one-sentence summary or the study design, or describe your own in a sentence. The answer goes into a property: an existing one, or a new one Key creates for the recipe.",
      "Rules fill without AI: a formula, or a pattern that finds text such as “n = 120” in the abstract.",
    ],
  ),
  "fill.source": explain(
    "Where the answer comes from",
    [
      "Choose what the model reads for each source: its metadata, the abstract, the beginning of the PDF’s text, named sections such as Methods (found when the PDF was indexed), your notes or your highlights.",
      "Less text is faster and cheaper; sections are the best way to point the model at the right part of a paper.",
    ],
    { privacy: "Only the parts you tick are sent, to the provider in Key Settings › AI assistant. With a local model nothing leaves this Mac." },
  ),
  "fill.shape": explain(
    "The shape of the answer",
    ["The answer is checked before it becomes a proposal: a number must be a number, a choice must be one of your options, a date a real date. Answers that do not fit are listed as failed instead of guessed."],
  ),
  "fill.test": explain(
    "Test before running",
    ["The test runs the recipe on three sources and shows each answer next to the passages it came from. Adjust the instruction until the answers are right, then run it on the selection, a collection or the whole library."],
  ),
  "fill.review": explain(
    "Reviewing proposals",
    [
      "Nothing is saved until you accept it. Accept all, or go through the list: accept, edit or reject each value. Quotes marked as found appear in the source; the others could not be checked.",
      "Values you typed yourself are never proposed over. Accepted values form one change you can undo, and Undo run takes back everything a run saved.",
    ],
  ),
  "fill.auto": explain(
    "Keep filled automatically",
    ["With this on, the recipe also runs on sources you add from now on, and saves answers straight into empty cells. They are marked as filled by the recipe and can be undone like any run."],
  ),
  "fill.recipes": explain(
    "Saved recipes",
    ["A recipe remembers what to fill, from where and how. Copy it as text to share it or to use it in another workspace, and paste one to import it."],
  ),
  "fill.onchange": explain(
    "When a source changes",
    [
      "Key remembers what each answer was worked out from: the recipe, the model and the exact text it read. When that text changes (you edit the abstract, the PDF is read again, a note is added) or you change the recipe, the answer may no longer fit.",
      "Choose to do nothing, to mark such answers as out of date with a small clock so you can fill them again when you like, or to fill them again automatically in the background, within a daily limit. Changes the recipe does not read mark nothing, and values you edited yourself are never replaced.",
    ],
    { privacy: "Filling again sends the same parts of the source as the first fill, to the same provider." },
  ),
  "fill.cell": explain(
    "Your value and the AI answer",
    [
      "When you change a value the AI filled in, Key keeps both: your value is what the library shows, exports and cites; the AI's answer stays beside it with the passages it came from, so you can compare them later.",
      "Use AI answer again puts the AI's answer back (undoable). Keep mine leaves your value and clears the out-of-date mark. Earlier answers show what the recipe said before it was filled again.",
    ],
  ),
  "fill.cost": explain(
    "Tokens and cost",
    ["Models count text in tokens, roughly four characters each. The estimate adds up the text a run would send and the answers it expects, priced at the provider’s list price. Local models cost nothing."],
  ),

} satisfies Record<string, HelpEntry>;

type Entries = typeof FILL_HELP;
declare module "../../../apps/key-office/apps/key/src/renderer/help-content" {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface ContributedHelp extends Entries {}
}

contributeHelp("org.key.fill", FILL_HELP);
