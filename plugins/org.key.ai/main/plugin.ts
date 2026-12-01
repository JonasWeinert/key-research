// org.key.ai in main: the AI service (service.ts: the chosen provider and model, sending requests)
// and its typed actions (manifest `"target": "main"`, person-only, decided by the kernel). Keys
// never leave Key's sealed secret store: main lends this plugin its own `ai:<provider>` names
// (`org.key.shell.ai`), and the renderer sees only whether one is set and its last four characters.
// Other plugins ask the provider through `org.key.ai.completion`, which leaves with the plugin, so
// fill's and review's AI steps say why they cannot run while it is off. The on-device models
// (search, PDF layout) are downloaded and kept by the workspace host (key-models); their actions
// run its `store_model*` commands. Started and stopped by the kernel with the plugin.
import type { MainActionHandler, MainPlugin } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import { AI_COMPLETION_SEAM, AiService, type AiCompletionSeam, type SecretStore } from "./service";

/** What main lends the AI service: where its settings are kept (as before the move, so nothing is
 *  lost), the secret store scoped to `ai:` names, the browser and the status bar. */
export interface AiHostSeam {
  settingsPath: string;
  secrets(): SecretStore | undefined;
  openExternal(url: string): void;
  notify(message: string): void;
}
export const AI_HOST_SEAM = "org.key.shell.ai";

/** Each provider action and the service command that answers it (service.ts `handle`). */
export const AI_COMMANDS: Record<string, string> = {
  "ai.status": "ai_status",
  "ai.providers": "ai_providers",
  "ai.choose": "ai_choose",
  "ai.setKey": "ai_set_key",
  "ai.removeKey": "ai_remove_key",
  "ai.setBaseUrl": "ai_set_base_url",
  "ai.setModel": "ai_set_model",
  "ai.test": "ai_test",
  "ai.models": "ai_models",
  "ai.openKeyPage": "ai_open_key_page",
  "ai.estimateCost": "ai_estimate_cost",
  "ai.describeFormula": "ai_describe_formula",
  "ai.suggestTagMerges": "agent_tag_suggestions",
};
/** The on-device models' actions and the workspace host's commands (any host answers for the Mac). */
export const MODEL_COMMANDS: Record<string, string> = {
  "ai.localModels.list": "store_models",
  "ai.localModels.download": "store_model_download",
  "ai.localModels.remove": "store_model_remove",
  "ai.localModels.import": "store_model_import",
};

const strip = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined && value !== null));

const plugin: MainPlugin = {
  id: "org.key.ai",
  async activate(context) {
    const host = context.service<AiHostSeam>(AI_HOST_SEAM);
    if (!host) throw Error("Key's main process lends the AI service nothing yet");
    const ai = new AiService({
      settingsPath: host.settingsPath,
      secrets: () => host.secrets(),
      invoke: (command, args, workspaceId) => context.invoke(workspaceId, command, args as Record<string, unknown>),
      emit: (event, value) => context.events.emit(event, value),
      openExternal: (url) => host.openExternal(url),
      notify: (message) => host.notify(message),
    });
    const handlers: Record<string, MainActionHandler> = {};
    for (const [action, command] of Object.entries(AI_COMMANDS))
      handlers[action] = async ({ workspaceId, ...args }) => ai.handle(command, strip(args), String(workspaceId));
    for (const [action, command] of Object.entries(MODEL_COMMANDS))
      handlers[action] = async ({ workspaceId, ...args }) => context.invoke(String(workspaceId), command, args);
    const offActions = context.actions(handlers);
    const offSeam = context.provide(AI_COMPLETION_SEAM, {
      ask: (request, signal) => ai.ask(request, signal),
      status: () => ai.status(),
      ready: () => ai.ready(),
      cost: (provider, model, tokensIn, tokensOut) => ai.cost(provider, model, tokensIn, tokensOut),
    } satisfies AiCompletionSeam);
    return {
      stop: async () => {
        offSeam();
        offActions();
      },
    };
  },
};
export default plugin;
