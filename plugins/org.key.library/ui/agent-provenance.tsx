// Provenance of a source's agent-made tags and fields (library.source.provenance, key-store
// journal.rs): a leaf mark beside each value an agent thread set that the person has not
// touched since, and a line per thread with an Undo of its changes to this source.
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { libraryAction, type AgentChanges, type AgentMark, type SourceAgentProvenance as SourceProvenance } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { ago } from "../../../apps/key-office/apps/key/src/renderer/reference-managers-api";
import "./agent-provenance.css";

const NONE: SourceProvenance = { fields: {}, tags: {}, changes: [] };
const FALLBACK_THREAD = "an agent thread";

/** Thread titles by actor ("agent:<api session id>"), when the agent plugin's thread list
 *  says which actors each thread used (`actors`); otherwise none are known. */
export async function threadTitles(): Promise<Map<string, string>> {
  const titles = new Map<string, string>();
  try {
    const threads = await bridge().action<{ title?: string; actors?: string[] }[]>("agent.threads", {});
    for (const thread of Array.isArray(threads) ? threads : []) {
      for (const actor of thread.actors ?? []) if (thread.title) titles.set(actor, thread.title);
    }
  } catch {
    // The agent plugin is off or its threads are not readable here.
  }
  return titles;
}

export function useAgentProvenance(workspaceId: string, sourceId: string, revision: unknown) {
  const [provenance, setProvenance] = useState<SourceProvenance>(NONE);
  const [titles, setTitles] = useState<Map<string, string>>(new Map());
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => bridge().on("library-changed", reload), [reload]);
  useEffect(() => {
    let current = true;
    libraryAction("library.source.provenance", { workspaceId, id: sourceId })
      .then((p) => {
        if (!current) return;
        setProvenance(p ?? NONE);
        if (p?.changes.length) void threadTitles().then((t) => current && setTitles(t));
      })
      .catch(() => current && setProvenance(NONE));
    return () => {
      current = false;
    };
  }, [workspaceId, sourceId, revision, tick]);
  return { provenance, titles, reload };
}

type Context = { provenance: SourceProvenance; titles: Map<string, string> };
export const AgentProvenance = createContext<Context>({ provenance: NONE, titles: new Map() });

const threadOf = (titles: Map<string, string>, actor: string) => titles.get(actor) ?? FALLBACK_THREAD;
const markTitle = (titles: Map<string, string>, mark: AgentMark) => `Added by the agent · ${threadOf(titles, mark.actor)} · ${ago(mark.at)}`;

/** The leaf mark after an agent-made value (nothing once the person has touched it). */
export function AgentLeaf({ mark }: { mark: AgentMark | undefined }) {
  const { titles } = useContext(AgentProvenance);
  if (!mark) return null;
  const title = markTitle(titles, mark);
  return (
    <span className="kx-agent-leaf" title={title} aria-label={title} role="img">
      <Icon name="sparkle" size={12} aria-hidden />
    </span>
  );
}

/** The mark of the first agent-made field among `keys`. */
export function useFieldMark(...keys: string[]): AgentMark | undefined {
  const { provenance } = useContext(AgentProvenance);
  for (const key of keys) if (provenance.fields[key]) return provenance.fields[key];
  return undefined;
}

export function useTagMark(tag: string): AgentMark | undefined {
  return useContext(AgentProvenance).provenance.tags[tag];
}

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** "3 changes by the agent in <thread> · 2 minutes ago — Undo", one line per thread. */
export function ProvenanceLines({ workspaceId, onUndone }: { workspaceId: string; onUndone: () => void }): ReactNode {
  const { provenance, titles } = useContext(AgentProvenance);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!provenance.changes.length) return null;
  const undo = async (changes: AgentChanges) => {
    setBusy(changes.actor);
    setError(null);
    try {
      // This source's entries by that thread, newest first; the thread's other changes stay.
      for (const seq of changes.seqs) await libraryAction("history.undoEntry", { workspaceId, seq });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
      onUndone();
    }
  };
  return (
    <div className="kx-agent-provenance">
      {provenance.changes.map((changes) => (
        <div key={changes.actor} className="kx-agent-provenance-line">
          <span className="kx-agent-leaf" aria-hidden>
            <Icon name="sparkle" size={12} />
          </span>
          <span className="kx-agent-provenance-text">
            {plural(changes.seqs.length, "change")} by the agent in {threadOf(titles, changes.actor)} · {ago(changes.at)}
          </span>
          <button type="button" className="kx-agent-provenance-undo" disabled={busy !== null} onClick={() => void undo(changes)}>
            Undo
          </button>
        </div>
      ))}
      {error && <div className="kx-agent-provenance-error" role="alert">{error}</div>}
    </div>
  );
}
