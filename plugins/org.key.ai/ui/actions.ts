// org.key.ai's typed actions (manifest.json `contributes.actions`, person-only, run by its main
// part), as the renderer calls them: through the kernel, never as raw commands. The provider
// settings are shell-only (Key Settings); each entry is the action's parameters without workspaceId.
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";

export interface AiActionContract {
  "ai.status": object;
  "ai.providers": object;
  "ai.choose": { provider: string };
  "ai.setKey": { provider: string; key: string };
  "ai.removeKey": { provider: string };
  "ai.setBaseUrl": { provider: string; baseUrl?: string };
  "ai.setModel": { provider?: string; model: string };
  "ai.test": { provider?: string; key?: string };
  "ai.models": { provider?: string; refresh?: boolean };
  "ai.openKeyPage": { provider: string };
  "ai.estimateCost": { inputTokens: number; outputTokens: number };
  "ai.describeFormula": { description: string };
  "ai.suggestTagMerges": { tags: string[]; instruction?: string };
  "ai.localModels.list": object;
  "ai.localModels.download": { id: string };
  "ai.localModels.remove": { id: string };
  "ai.localModels.import": { path: string };
}

/** Runs one of the plugin's actions in the workspace; absent (undefined) parameters are left out. */
export function aiAction<T = unknown, K extends keyof AiActionContract = keyof AiActionContract>(name: K, workspaceId: string | undefined, params: AiActionContract[K] = {} as AiActionContract[K]): Promise<T> {
  const defined = Object.fromEntries(Object.entries(params as Record<string, unknown>).filter(([, value]) => value !== undefined));
  return bridge().action(name, { workspaceId: workspaceId ?? "", ...defined });
}
