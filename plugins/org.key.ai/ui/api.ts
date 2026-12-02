// What org.key.ai offers other plugins' UI (import with `import type`; reach it through the
// seams, which are absent while AI providers are turned off).
import type { ReactNode } from "react";
import type { ModelsListing } from "./models-ui";

export type { ModelInfo, ModelsListing } from "./models-ui";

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

/** `org.key.ai.models`: the on-device models' group in Settings › Search & indexing and the
 *  download card on Home and in the library. */
export interface AiModels {
  LocalModels(props: {
    workspaceId?: string;
    statusModels?: ModelsListing;
    autoDownload: boolean;
    onAutoDownload: (value: boolean) => void;
    ownSourcesOnly?: boolean;
    onOwnSourcesOnly?: (value: boolean) => void;
    accelerator?: string;
  }): ReactNode;
  ModelDownloadCard(props: { invoke: <T>(command: string, args?: Record<string, unknown>, workspaceId?: string) => Promise<T>; workspaceId?: string; active?: boolean; compact?: boolean }): ReactNode;
}
export const AI_MODELS_SEAM = "org.key.ai.models";

/** What a caller says when it needs AI while the plugin is off. */
export const AI_OFF = "AI providers is turned off in Key Settings › Plugins.";
