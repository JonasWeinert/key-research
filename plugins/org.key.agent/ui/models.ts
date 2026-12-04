// The models the composer's picker offers for each agent: the list the agent's own tool
// reports (`agent.catalog`: Codex's model/list, Claude Code's and ACP agents' own lists).
// Until that list arrives, or when a tool lists none, the picker offers built-in defaults
// (Claude Code's aliases). Any name typed in the search, and the ones used in earlier
// threads, are offered too.
import type { ProviderId, ProviderLists, ThreadSummary } from "./model";

export type ModelChoice = { provider: ProviderId; model: string | null; label: string; description: string };
/** Each agent's lists, as far as they are known. */
export type ListsByProvider = Partial<Record<ProviderId, ProviderLists>>;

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

/** The agent's own list when it reported one, after the "Default" row; else the built-in one. */
function base(provider: ProviderId, lists?: ProviderLists | null): ModelChoice[] {
  const reported = lists?.models;
  if (!reported?.length) return CATALOGUE[provider];
  const fallback = CATALOGUE[provider][0];
  const preset = reported.find((m) => m.isDefault);
  // Claude Code's "default" entry is its own setting: that is the Default row.
  const named = reported.filter((m) => !(provider === "claude" && m.id === "default"));
  const defaultRow: ModelChoice = { ...fallback, description: preset && preset.id !== "default" ? `Now ${preset.label}` : (preset?.description ?? fallback.description) };
  return [defaultRow, ...named.map((m) => ({ provider, model: m.id, label: m.label, description: m.description ?? (m.isDefault ? "The default" : m.id) }))];
}

/** The choices for one agent: its list, then models used in earlier threads. */
export function modelChoices(provider: ProviderId, threads: ThreadSummary[] = [], lists?: ProviderLists | null): ModelChoice[] {
  const choices = base(provider, lists);
  const known = new Set(choices.map((c) => c.model));
  const used = [...new Set(threads.filter((t) => t.provider === provider && t.model && !known.has(t.model)).map((t) => t.model!))];
  return [...choices, ...used.slice(0, 6).map((model) => ({ provider, model, label: model, description: "Used in an earlier thread" }))];
}

/** "Sonnet", "Default", or the model's own name. */
export function modelLabel(provider: ProviderId | null, model: string | null, lists?: ProviderLists | null): string {
  if (!provider) return "Agent";
  const found = base(provider, lists).find((c) => c.model === model) ?? CATALOGUE[provider].find((c) => c.model === model);
  return found ? found.label : model ?? "Default";
}

/** Whether the picker may offer the typed text as a model name for this agent. */
export const takesCustomModel = (provider: ProviderId) => provider !== "acp";
