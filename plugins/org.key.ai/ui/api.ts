// What org.key.ai offers other plugins' UI (import with `import type`; reach it through the
// seams, which are absent while AI providers are turned off).

/** Whether a provider is ready, and why not. */
export interface AiStatus {
  configured: boolean;
  available?: boolean;
  provider?: string;
  providerName?: string;
  model?: string;
  local?: boolean;
  reason?: string;
}

/** `org.key.ai.assist`: AI tasks a person starts elsewhere in Key (a drafted formula, fill's cost
 *  estimates, tag merges). Absent while AI providers is off: callers hide their AI buttons or say
 *  why (`AI_OFF`). */
export interface AiAssist {
  status(workspaceId: string): Promise<AiStatus>;
  estimateCost(workspaceId: string, inputTokens: number, outputTokens: number): Promise<{ provider?: string; model?: string; local?: boolean; cost?: number }>;
  describeFormula(workspaceId: string, description: string): Promise<{ formula: string; explanation: string; analysis: unknown }>;
  suggestTagMerges(workspaceId: string, tags: string[], instruction?: string): Promise<{ groups: { from: string[]; to: string; reason: string }[]; provider?: string; model?: string }>;
}
export const AI_ASSIST_SEAM = "org.key.ai.assist";

/** What a caller says when it needs AI while the plugin is off. */
export const AI_OFF = "AI providers is turned off in Key Settings › Plugins.";
