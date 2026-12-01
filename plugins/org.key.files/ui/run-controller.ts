import "./actions";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
export interface RunResult { session: number; plan: { argv: string[]; environment: { id: string; title: string } } }
/** The run control's intent: settle disk saves, launch through Rust, then give the
 * resulting PTY to the terminal surface. No shell construction in the renderer. */
export async function runFile(workspaceId: string, id: string, flush: () => Promise<void>, showTerminal: (run: RunResult) => void, environmentId?: string) {
  await flush();
  const run = await libraryAction("library.file.run", { workspaceId, id, ...(environmentId ? { environmentId } : {}) });
  showTerminal(run);
  return run;
}
