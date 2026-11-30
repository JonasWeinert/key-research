import type { Invoke } from "../library-api";
export interface RunResult { session: number; plan: { argv: string[]; environment: { id: string; title: string } } }
/** The run control's intent: settle disk saves, launch through Rust, then give the
 * resulting PTY to the terminal surface. No shell construction in the renderer. */
export async function runFile(invoke: Invoke, workspaceId: string, id: string, flush: () => Promise<void>, showTerminal: (run: RunResult) => void, environmentId?: string) {
  await flush();
  const run = await invoke<RunResult>("file_run", { id, ...(environmentId ? { environmentId } : {}) }, workspaceId);
  showTerminal(run);
  return run;
}
