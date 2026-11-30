// Test-only: one fake host answers both a view's legacy `invoke` calls and its typed
// `bridge().action` calls. Each action reaches the legacy command it adapts with the same
// arguments, minus workspaceId. Unless B1_LEGACY is set, the migrated legacy commands are
// refused, so a passing run cannot hide a legacy fallback. With B1_LEGACY set, the same
// tests run on the original controls (the "before" run of a migration).
import type { Invoke } from "./library-api";

export const strictActions = !process.env.B1_LEGACY;

export interface ActionHost {
  invoke: Invoke;
  action: <T>(name: string, params: Record<string, unknown>) => Promise<T>;
  install(extra?: Record<string, unknown>): void;
}

/** `routes` names each action's legacy command; `answer` is the fake host. */
export function actionHost(answer: Invoke, routes: Record<string, string>): ActionHost {
  const migrated = new Set(Object.values(routes));
  const invoke: Invoke = ((command: string, args?: Record<string, unknown>, workspaceId?: string, ...rest: unknown[]) => {
    if (strictActions && migrated.has(command)) return Promise.reject(Error(`Legacy call ${command}`));
    return (answer as (...a: unknown[]) => Promise<unknown>)(command, args, workspaceId, ...rest);
  }) as Invoke;
  const action = async <T,>(name: string, params: Record<string, unknown>): Promise<T> => {
    const command = routes[name];
    if (!command) throw Error(`Unexpected action ${name}`);
    const { workspaceId, ...args } = params;
    if (typeof workspaceId !== "string" || !workspaceId) throw Error(`${name} needs an explicit workspaceId`);
    return answer<T>(command, args, workspaceId);
  };
  return {
    invoke,
    action,
    install(extra = {}) {
      // Node-environment tests have no window; the bridge reads window.key.
      const global = globalThis as unknown as { window?: unknown };
      global.window ??= globalThis;
      const current = (window as unknown as { key?: Record<string, unknown> }).key ?? {};
      (window as unknown as { key: unknown }).key = { on: () => () => {}, ...current, ...extra, invoke, action };
    },
  };
}

/** Install a typed host over `answer` and return the legacy invoke a view still receives. */
export function typedHost(answer: unknown, routes: Record<string, string>): Invoke {
  const host = actionHost(answer as Invoke, routes); host.install(); return host.invoke;
}

export const FILE_ROUTES: Record<string, string> = {
  "library.file.text.read": "file_text_read", "library.file.text.save": "file_text_save", "library.file.table.read": "file_table_read",
  "library.file.run.plan": "file_run_plan", "library.file.run": "file_run", "library.file.environments": "file_environments",
  "library.terminal.open": "file_terminal_open", "library.terminal.input": "file_terminal_input", "library.terminal.resize": "file_terminal_resize",
  "library.terminal.poll": "file_terminal_poll", "library.terminal.close": "file_terminal_close",
};
