import { useCallback, useEffect, useRef, useState } from "react";
import "./actions";
import { Toolbar } from "@key/design-system";
import { FileBanner } from "./FileBanner";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { runFile, type RunResult } from "./run-controller";
export interface RunPlanResult { supported: boolean; plan: RunResult["plan"] | null; environments: { id: string; title: string }[]; refreshing: boolean; error?: string }
export function useFileRunner(workspaceId: string, id: string, flush: () => Promise<void>, onRun: (result: RunResult) => void) {
  const [plan, setPlan] = useState<RunPlanResult>(), [environment, setEnvironment] = useState(""), [error, setError] = useState(""), [running, setRunning] = useState(false);
  const live = useRef(false), busy = useRef(false), generation = useRef(0), lifetime = useRef(0), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef({ flush, onRun }); latest.current = { flush, onRun };
  const load = useCallback(async (refresh = false) => {
    const current = ++generation.current;
    try {
      const result = await libraryAction("library.file.run.plan", { workspaceId, id, refresh });
      if (!live.current || current !== generation.current) return;
      setPlan(result); setError(result.error ?? "");
      setEnvironment(previous => result.environments.some(e => e.id === previous) ? previous : result.plan?.environment.id ?? result.environments[0]?.id ?? "");
      if (result.refreshing) timer.current = setTimeout(() => void load(), 500);
    } catch (error) { if (live.current && current === generation.current) setError(String(error).replace(/^Error: /, "")); }
  }, [workspaceId, id]);
  useEffect(() => { ++lifetime.current; live.current = true; setPlan(undefined); setEnvironment(""); setError(""); void load(); return () => { ++lifetime.current; live.current = false; ++generation.current; clearTimeout(timer.current); }; }, [load]);
  const run = async () => {
    if (busy.current || !environment || !plan?.supported) return;
    const started = lifetime.current;
    busy.current = true; setRunning(true); setError("");
    try { await runFile(workspaceId, id, () => latest.current.flush(), result => {
      if (live.current && started === lifetime.current) latest.current.onRun(result);
      else void libraryAction("library.terminal.close", { workspaceId, session: result.session }).catch(() => {});
    }, environment); }
    catch (error) { if (live.current && started === lifetime.current) setError(String(error).replace(/^Error: /, "")); }
    finally { busy.current = false; if (live.current) setRunning(false); }
  };
  return { plan, environment, setEnvironment, error, running, run, refresh: () => { clearTimeout(timer.current); void load(true); } };
}
/** The run controls on their own, for the editor's toolbar row; their error is shown by the view. */
export function RunButtons({ runner }: { runner: ReturnType<typeof useFileRunner> }) {
  if (!runner.plan?.supported) return null;
  return <span className="kx-run-control">
    <button data-command-id="files.run" disabled={!runner.environment || runner.running} onClick={() => void runner.run()} aria-label="Run file"><Icon name="play" size={11} filled /> Run</button>
    <label><span className="kx-run-env-label">Environment</span> <select aria-label="Run environment" value={runner.environment} onChange={event => runner.setEnvironment(event.target.value)} disabled={runner.running}>
      {!runner.environment && <option value="">No interpreter found</option>}{runner.plan.environments.map(env => <option value={env.id} key={env.id}>{env.title}</option>)}
    </select></label><button disabled={runner.running} onClick={runner.refresh}>Refresh environments</button><span role="status">{runner.running ? "Starting…" : runner.plan.refreshing ? "Refreshing environments…" : ""}</span>
  </span>;
}
export default function RunControl({ runner }: { runner: ReturnType<typeof useFileRunner> }) {
  if (!runner.plan?.supported) return null;
  return <div className="kx-run-control-row">
    <Toolbar className="kx-file-toolbar" aria-label="Run file controls"><RunButtons runner={runner} /></Toolbar>
    {runner.error && <FileBanner>{runner.error}</FileBanner>}
  </div>;
}
