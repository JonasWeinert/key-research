// org.key.ai's explanations, contributed to the shell's help registry (help-content.ts) when the
// package loads: Key Settings › AI assistant's hints and explanations and the on-device models'
// (Settings › Search & indexing). Typed for the shell through `ContributedHelp`, so a wrong id
// fails the typecheck.
import { contributeHelp, helpEntries, type HelpEntry } from "../../../apps/key-office/apps/key/src/renderer/help-content";

const { hint, explain } = helpEntries;

export const AI_HELP = {
  // ── Settings: AI ─────────────────────────────────────────────────────────────────────
  "settings.ai.intro": hint("Three steps: choose a provider, connect it, pick a model. Key uses it only for tasks you start, such as Fill with AI."),
  "settings.ai.provider": explain(
    "AI assistant",
    [
      "Some tasks, like filling a property from each source’s abstract or drafting a formula from a sentence, can use a large language model. You choose which one: a local app such as Ollama or LM Studio that runs on this Mac, or a hosted service you have an account with.",
      "Nothing is sent until you start such a task, and then only the passages that task needs. A fill recipe shows exactly which parts of each source it sends before it runs.",
    ],
    { privacy: "With a local model nothing leaves this Mac. With a hosted one, the passages go to that provider." },
  ),
  "settings.ai.choose": explain(
    "Which provider?",
    [
      "Hosted providers (Anthropic, OpenAI, Google and others) are fast and careful, and charge a few cents per hundred sources. You need an account and an API key.",
      "Ollama and LM Studio run a model on this Mac: free and private, but slower and less careful with long papers. Other connects any service that speaks the OpenAI chat format.",
    ],
  ),
  "settings.ai.key": explain(
    "An API key",
    ["An API key is a long password that lets Key use your account with the provider. The provider bills that account for what Key asks; nobody else can use the key."],
    {
      steps: ["Choose Get a key and sign in at the provider.", "Create a key and copy it.", "Paste it here and choose Save. Key tests it straight away."],
      privacy: "The key stays in your Keychain (or encrypted in Key’s data folder) and is sent only to that provider.",
    },
  ),
  "settings.ai.local": explain(
    "A model on this Mac",
    ["Ollama and LM Studio are free apps that download a model and run it on this Mac. Key talks to them at a local address, so the text never leaves the computer."],
    {
      steps: ["Install the app and download a model in it.", "Start it (LM Studio: start the server in its Developer tab).", "Choose Test here: Key lists the models it finds."],
      example: "Ollama answers on http://localhost:11434/v1",
    },
  ),
  "settings.ai.model": explain(
    "Choosing a model",
    [
      "Smaller models are faster and cheaper and do well at short answers: a label, a number, yes or no. Larger ones are more careful with long methods sections and subtle classifications.",
      "You can test a recipe on three sources before a full run, so it is easy to try the cheaper model first.",
    ],
  ),
  "settings.ai.privacy": explain(
    "What the AI assistant sends",
    [
      "Only what a task you start needs. For a fill recipe that is, per source, the parts you chose: metadata, abstract, the beginning of the PDF’s text or named sections, your notes or highlights. For a drafted formula, your description and the names of your properties.",
      "Key never sends your whole library in the background, and never sends files.",
    ],
    { privacy: "Hosted providers receive the text under their own terms; a local model keeps it on this Mac." },
  ),

  // ── On-device models ─────────────────────────────────────────────────────────────────
  "model.download": explain(
    "Model download",
    [
      "Some features use small AI models that run on this Mac: one to search by meaning (so “sleep and memory” also finds “consolidation during rest”) (about 310 MB), one to understand PDF layouts (about 66 MB) and one for search inside the reader (about 24 MB). Each is downloaded once, the first time it is needed, from Hugging Face, a public site that hosts models, and checked before use.",
      "After that they work without the internet. Remove deletes them; Key downloads them again when needed. On a Mac without internet, add a model from a file.",
    ],
    { privacy: "Downloading is a plain file download. Nothing about you or your library is sent, and the models never send anything." },
  ),
  "model.sources": explain(
    "Where models come from",
    [
      "Key keeps a copy of every model in its own repositories on Hugging Face, pinned to one version, and checks each file against its published checksum.",
      "If Key’s copy cannot be reached, Key can fetch the same file from the publisher of the original model instead. It must match the same checksum, so it is the same file.",
      "Turn this on to use Key’s repositories only, for example where your institution allows only known sources. Each model shows where it came from.",
    ],
  ),
} satisfies Record<string, HelpEntry>;

type Entries = typeof AI_HELP;
declare module "../../../apps/key-office/apps/key/src/renderer/help-content" {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface ContributedHelp extends Entries {}
}

contributeHelp("org.key.ai", AI_HELP);
