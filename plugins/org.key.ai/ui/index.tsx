// org.key.ai in the renderer: Key Settings › AI assistant, the sidebar's line for an on-device
// model downloading, and the seams other areas draw AI through: `org.key.ai.assist` (a drafted
// formula, fill's costs) and `org.key.ai.models` (Settings › Search & indexing's models group,
// the download card on Home and in the library). All of it leaves while the plugin is off.
import { contributeHost, type AppHostContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/hosts";
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { contributeSettingsPage } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import { ModelDownloadCard, ModelProgressPill, useModelProgress } from "./model-progress";
import { LocalModels } from "./models-ui";
import AiSetup from "./AiSetup";
import { aiAction } from "./actions";
import { AI_ASSIST_SEAM, AI_MODELS_SEAM, type AiAssist, type AiModels } from "./api";

const OWNER = "org.key.ai";

/** The model is shared by every workspace, so any host can report it. */
function ModelProgressLine({ invoke, workspaceId, workspaces }: AppHostContext) {
  return <ModelProgressPill progress={useModelProgress(invoke, workspaceId || workspaces[0]?.id)} />;
}

contributeHost(OWNER, { id: "model-progress", slot: "sidebar.footer", order: 10 }, { render: (cx) => <ModelProgressLine {...cx} /> });

// Key Settings › AI assistant, after Services & API keys where the shell listed it before the package.
contributeSettingsPage(OWNER, "app", 2, { id: "ai", label: "AI assistant", icon: "sparkle", after: "services", keywords: "provider openai ollama lm studio endpoint model" }, ({ workspaceId }) => <AiSetup workspaceId={workspaceId} />);

provideSeam<AiAssist>(OWNER, AI_ASSIST_SEAM, {
  status: (workspaceId) => aiAction("ai.status", workspaceId),
  estimateCost: (workspaceId, inputTokens, outputTokens) => aiAction("ai.estimateCost", workspaceId, { inputTokens, outputTokens }),
  describeFormula: (workspaceId, description) => aiAction("ai.describeFormula", workspaceId, { description }),
  suggestTagMerges: (workspaceId, tags, instruction) => aiAction("ai.suggestTagMerges", workspaceId, { tags, instruction }),
});
provideSeam<AiModels>(OWNER, AI_MODELS_SEAM, { LocalModels, ModelDownloadCard });
