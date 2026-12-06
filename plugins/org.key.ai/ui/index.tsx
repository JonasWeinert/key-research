// org.key.ai in the renderer: Settings › Agents' "Key's own AI" section and the seam other areas draw AI through,
// `org.key.ai.assist` (a drafted formula, fill's status and costs). All of it leaves while the plugin
// is off. The on-device models (search, PDF layout) are the kernel's model store's, not this
// plugin's: their settings, card and sidebar line stay while it is off.
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { contributeSettingsSection } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import AiSetup from "./AiSetup";
import { aiAction } from "./actions";
import { AI_ASSIST_SEAM, type AiAssist } from "./api";

const OWNER = "org.key.ai";

// Settings › Key's AI (the shell's page): the provider and model Key itself uses. The agents
// have their own page.
contributeSettingsSection(OWNER, "app", "ai", "key-ai", 100, ({ workspaceId }) => (
  <section className="kx-ai-section" aria-label="Key’s AI">
    <AiSetup workspaceId={workspaceId} />
  </section>
));

provideSeam<AiAssist>(OWNER, AI_ASSIST_SEAM, {
  status: (workspaceId) => aiAction("ai.status", workspaceId),
  estimateCost: (workspaceId, inputTokens, outputTokens) => aiAction("ai.estimateCost", workspaceId, { inputTokens, outputTokens }),
  describeFormula: (workspaceId, description) => aiAction("ai.describeFormula", workspaceId, { description }),
  suggestTagMerges: (workspaceId, tags, instruction) => aiAction("ai.suggestTagMerges", workspaceId, { tags, instruction }),
});
