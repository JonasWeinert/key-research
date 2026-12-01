// org.key.fill in main: the driver's typed actions (manifest `"target": "main"`, decided by the
// kernel), which start, pause, resume and cancel runs and list the active ones, and `auto`, which
// the plugin's scheduled job runs in each running workspace (the kernel's ledger wakes it: never
// early, later under battery or load). The driver (driver.ts) asks main's AI service through its
// seam. Started and stopped by the kernel with the plugin (main/app-plugins.ts).
import type { MainPlugin } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import type { AiCompletionSeam } from "../../../apps/key-office/apps/key/src/main/ai/service";
import { FillDriver } from "./driver";

const AI = "org.key.ai.completion";

const plugin: MainPlugin = {
  id: "org.key.fill",
  async activate(context) {
    const driver = new FillDriver({
      invoke: (workspaceId, command, args) => context.invoke(workspaceId, command, args),
      ai: () => context.service<AiCompletionSeam>(AI),
      emit: (event, value) => context.events.emit(event, value),
      // The status bar's notice (loaded when needed: it binds Electron's dialogs).
      notify: (message) => void import("../../../apps/key-office/apps/key/src/main/app-notices").then((notices) => notices.notify("error", message)),
    });
    const ws = (params: Record<string, unknown>) => String(params.workspaceId);
    const off = context.actions({
      "fill.driver.start": async ({ workspaceId: _ws, ...args }) => driver.start(String(_ws), args),
      "fill.driver.pause": async (params) => driver.setRun(ws(params), String(params.runId), "paused"),
      "fill.driver.resume": async (params) => driver.setRun(ws(params), String(params.runId), "running"),
      "fill.driver.cancel": async (params) => driver.setRun(ws(params), String(params.runId), "cancelled"),
      "fill.driver.active": async (params) => driver.active(ws(params)),
      "fill.driver.auto": async (params) => {
        await driver.auto(ws(params));
        return null;
      },
    });
    return {
      stop: async () => {
        driver.stop();
        off();
      },
    };
  },
};
export default plugin;
