// org.key.ai in the renderer: Key Settings › AI assistant and the seam other areas draw AI through,
// `org.key.ai.assist` (a drafted formula, fill's status and costs). All of it leaves while the plugin
// is off. The on-device models (search, PDF layout) are the kernel's model store's, not this
// plugin's: their settings, card and sidebar line stay while it is off.
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { contributeSettingsPage } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import AiSetup from "./AiSetup";
import { aiAction } from "./actions";
import { AI_ASSIST_SEAM, type AiAssist } from "./api";

const OWNER = "org.key.ai";

// Key Settings › AI assistant, after Services & API keys where the shell listed it before the package.
contributeSettingsPage(OWNER, "app", 2, { id: "ai", label: "AI assistant", icon: "sparkle", after: "services", keywords: "provider openai ollama lm studio endpoint model" }, ({ workspaceId }) => <AiSetup workspaceId={workspaceId} />);

provideSeam<AiAssist>(OWNER, AI_ASSIST_SEAM, {
  status: (workspaceId) => aiAction("ai.status", workspaceId),
  estimateCost: (workspaceId, inputTokens, outputTokens) => aiAction("ai.estimateCost", workspaceId, { inputTokens, outputTokens }),
  describeFormula: (workspaceId, description) => aiAction("ai.describeFormula", workspaceId, { description }),
  suggestTagMerges: (workspaceId, tags, instruction) => aiAction("ai.suggestTagMerges", workspaceId, { tags, instruction }),
});
