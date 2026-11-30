// The models the composer's picker offers for each agent. Claude Code takes its model
// aliases; Codex and ACP agents keep their own default unless the user names a model (the
// picker offers any name typed in its search, and the ones used in earlier threads).
import type { ProviderId, ThreadSummary } from "./model";

export type ModelChoice = { provider: ProviderId; model: string | null; label: string; description: string };

const CATALOGUE: Record<ProviderId, ModelChoice[]> = {
  claude: [
    { provider: "claude", model: null, label: "Default", description: "The model your Claude Code is set to" },
    { provider: "claude", model: "opus", label: "Opus", description: "Most capable, for long research and writing tasks" },
    { provider: "claude", model: "sonnet", label: "Sonnet", description: "Fast and capable, for everyday work" },
    { provider: "claude", model: "haiku", label: "Haiku", description: "Quickest, for lookups and small edits" },
  ],
  codex: [
    { provider: "codex", model: null, label: "Default", description: "The model in your Codex settings" },
  ],
  acp: [
    { provider: "acp", model: null, label: "Agent’s model", description: "The agent chooses its own model" },
  ],
};

export const PROVIDER_BLURB: Record<ProviderId, string> = {
  codex: "OpenAI’s coding agent",
  claude: "Anthropic’s coding agent",
  acp: "Any Agent Client Protocol agent",
};

/** The choices for one agent: its catalogue, then models used in earlier threads. */
export function modelChoices(provider: ProviderId, threads: ThreadSummary[] = []): ModelChoice[] {
  const base = CATALOGUE[provider];
  const known = new Set(base.map((c) => c.model));
  const used = [...new Set(threads.filter((t) => t.provider === provider && t.model && !known.has(t.model)).map((t) => t.model!))];
  return [...base, ...used.slice(0, 6).map((model) => ({ provider, model, label: model, description: "Used in an earlier thread" }))];
}

/** "Sonnet", "Default", or the model's own name. */
export function modelLabel(provider: ProviderId | null, model: string | null): string {
  if (!provider) return "Agent";
  const found = CATALOGUE[provider].find((c) => c.model === model);
  return found ? found.label : model ?? "Default";
}

/** Whether the picker may offer the typed text as a model name for this agent. */
export const takesCustomModel = (provider: ProviderId) => provider !== "acp";
