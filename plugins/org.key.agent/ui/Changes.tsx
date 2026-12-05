// After the fact: everything a thread changed, with Undo per change and Undo all. Library
// changes come from the kernel's journal, where each write a thread's Key tools make is
// recorded under the thread's actor (`agent:<api session>`, model `actors`); file edits come
// from the thread's snapshots (Revert). The desk window mounts <Changes> in its work pane;
// the thread's result cards and ⌘Z use `undoCalls`.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { AgentIcon } from "./AgentIcon";
import { describe } from "./labels";
import { relativeTime, snapshotFor, type Actor, type ToolItem } from "./model";
import { agentApi, type AgentState, type JournalEntry } from "./useAgent";
import "./agent-perms.css";

type Journal = { entries?: JournalEntry[]; undo?: JournalEntry | null };
const SLACK_BEFORE = 1_000;
const SLACK_AFTER = 3_000;

function library() {
  const api = agentApi();
  if (!api?.library) throw new Error("The library is not available in this window");
  return api.library.bind(api);
}

/** The journal entries of the thread's actors (newest first). */
export async function threadEntries(actors: Actor[]): Promise<(JournalEntry & { workspaceId: string })[]> {
  const run = library();
  const lists = await Promise.all(actors.map(async ({ actor, workspaceId }) => {
    const journal = await run<Journal>("history.list", { workspaceId, actor, limit: 200 }).catch(() => null);
    // A journal that does not filter by actor yet returns everyone's: keep the thread's only.
    return (journal?.entries ?? []).filter((e) => e.actor === actor).map((e) => ({ ...e, workspaceId }));
  }));
  return lists.flat().sort((a, b) => b.createdAt - a.createdAt);
}

/** Undoes one journal entry; out of order when the journal can, else only when it is newest. */
export async function undoEntry(workspaceId: string, seq: number) {
  const run = library();
  try {
    await run("history.undoEntry", { workspaceId, seq });
  } catch (error) {
    const journal = await run<Journal>("history.list", { workspaceId, limit: 1 }).catch(() => null);
    if (journal?.undo?.seq !== seq) throw error;
    await run("history.undo", { workspaceId });
  }
}

/** Undoes what these calls changed: the thread's journal entries made while they ran. When the
 *  journal does not attribute writes yet, entries made in the calls' time window are used. */
export async function undoCalls(actors: Actor[] | undefined, calls: ToolItem[]) {
  const windows = calls.map((c) => [(c.call?.startedAt ?? c.at) - SLACK_BEFORE, (c.call?.endedAt ?? c.endedAt ?? c.at) + SLACK_AFTER] as const);
  const within = (at: number) => windows.some(([from, to]) => at >= from && at <= to);
  let found: { workspaceId: string; seq: number }[] = [];
  if (actors?.length) found = (await threadEntries(actors)).filter((e) => !e.undone && within(e.createdAt));
  if (!found.length) {
    const workspaceId = actors?.[0]?.workspaceId;
    if (!workspaceId) throw new Error("This change was made before Key recorded who made it: undo it from the library’s Edit menu");
    const journal = await library()<Journal>("history.list", { workspaceId, limit: 50 }).catch(() => null);
    found = (journal?.entries ?? []).filter((e) => !e.undone && within(e.createdAt) && !e.actor).map((e) => ({ workspaceId, seq: e.seq }));
  }
  if (!found.length) throw new Error("Key can’t find this change in the library’s history");
  // Newest first, so each undo meets the state its entry left.
  for (const entry of found.sort((a, b) => b.seq - a.seq)) await undoEntry(entry.workspaceId, entry.seq);
}

/** Undoes every change the thread's actors made, newest first. */
export async function undoAllOf(actors: Actor[]) {
  const run = library();
  for (const { actor, workspaceId } of actors) {
    try {
      await run("history.undoActor", { workspaceId, actor });
    } catch {
      const entries = (await threadEntries([{ actor, workspaceId }])).filter((e) => !e.undone);
      for (const entry of entries) await undoEntry(workspaceId, entry.seq);
    }
  }
}

/** The thread's library changes, refreshed when the thread's turns end. */
export function useThreadChanges(agent: AgentState) {
  const actors = agent.conversation.actors ?? [];
  const key = actors.map((a) => a.actor).join(",");
  const [entries, setEntries] = useState<(JournalEntry & { workspaceId: string })[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(() => {
    if (!actors.length) { setEntries([]); return Promise.resolve(); }
    return threadEntries(actors).then((found) => { setEntries(found); setError(null); }, (e: Error) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const turns = agent.conversation.items.filter((i) => i.kind === "tool" && i.call?.ok).length;
  useEffect(() => { void refresh(); }, [refresh, turns, agent.conversation.running]);
  return { entries, error, refresh };
}

/** The work pane's Changes list: library changes and file edits, Undo per change and Undo all. */
export function Changes({ agent, threadId, workspaceId }: { agent: AgentState; threadId?: string | null; workspaceId?: string | null }) {
  const id = threadId ?? agent.selected;
  const { entries, error, refresh } = useThreadChanges(agent);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const c = agent.conversation;
  const files = useMemo(() => c.diffs.map((d) => ({ diff: d, snapshot: snapshotFor(c, d) })).filter((f) => f.snapshot).reverse(), [c]);
  const shown = (entries ?? []).filter((e) => !workspaceId || e.workspaceId === workspaceId);
  const open = shown.filter((e) => !e.undone);
  const openFiles = files.filter((f) => !f.snapshot!.reverted);
  // Each entry's words: the step that made it, when one ran at that time.
  const steps = c.items.filter((i): i is ToolItem => i.kind === "tool" && Boolean(i.call?.ok));
  const stepOf = (at: number) => steps.find((s) => at >= s.call!.startedAt - SLACK_BEFORE && at <= s.call!.endedAt + SLACK_AFTER);
  const act = (key: string, work: () => Promise<unknown>) => {
    setBusy(key);
    setProblem(null);
    work().then(() => refresh(), (e: Error) => setProblem(e.message)).finally(() => setBusy(null));
  };
  if (!id) return <div className="kx-agent-pane-empty">Choose a thread to see what it changed.</div>;
  const total = open.length + openFiles.length;
  return (
    <div className="kx-agent-changes">
      <header className="kx-agent-changes-head">
        <span>{total ? `${total} ${total === 1 ? "change" : "changes"} from this thread` : "No changes from this thread"}</span>
        <span className="kx-agent-spring" />
        {total > 0 && !confirming && <button type="button" className="kx-agent-button is-small" onClick={() => setConfirming(true)}>Undo all</button>}
      </header>
      {confirming && (
        <div className="kx-agent-changes-confirm" role="alertdialog" aria-label="Undo all changes from this thread">
          <span>Undo all {total} changes from this thread? Your own edits since stay.</span>
          <button type="button" className="kx-agent-button is-small" onClick={() => setConfirming(false)}>Cancel</button>
          <button type="button" className="kx-agent-button is-small is-primary" disabled={busy !== null}
            onClick={() => act("all", async () => {
              await undoAllOf(c.actors ?? []);
              for (const f of openFiles) await agent.revertFile(f.snapshot!.snapshot);
              setConfirming(false);
            })}>Undo all</button>
        </div>
      )}
      {(problem || error) && <p className="kx-agent-changes-problem" role="alert"><Icon name="warning" size={12} />{problem ?? error}</p>}
      <ul className="kx-agent-changes-list">
        {shown.map((entry) => {
          const step = stepOf(entry.createdAt);
          return (
            <li key={`${entry.workspaceId}:${entry.seq}`} className={entry.undone ? "is-undone" : ""}>
              <span className="kx-agent-changes-icon"><AgentIcon name="key" size={12} /></span>
              <span className="kx-agent-changes-text">
                <span className="kx-agent-changes-words">{step ? describe(step).text : entry.label}</span>
                <span className="kx-agent-changes-meta">{entry.count > 1 ? `${entry.count} items · ` : ""}{relativeTime(entry.createdAt)}{step?.via && step.via !== "you" ? ` · allowed ${step.via === "thread" ? "for this thread" : step.via === "workspace" ? "in this workspace" : "in Settings"}` : ""}</span>
              </span>
              {entry.undone ? <span className="kx-agent-tool-flag">Undone</span> : (
                <button type="button" className="kx-agent-button is-small" disabled={busy !== null} onClick={() => act(`e${entry.seq}`, () => undoEntry(entry.workspaceId, entry.seq))}>Undo</button>
              )}
            </li>
          );
        })}
        {files.map(({ diff, snapshot }) => (
          <li key={`${diff.itemId}:${diff.path}`} className={snapshot!.reverted ? "is-undone" : ""}>
            <span className="kx-agent-changes-icon"><AgentIcon name="pen" size={12} /></span>
            <span className="kx-agent-changes-text">
              <span className="kx-agent-changes-words">{snapshot!.existed ? "Edited" : "Created"} {diff.path.split("/").pop()}</span>
              <span className="kx-agent-changes-meta" title={diff.path}>{relativeTime(diff.at)}</span>
            </span>
            {snapshot!.reverted ? <span className="kx-agent-tool-flag">Reverted</span> : (
              <button type="button" className="kx-agent-button is-small" disabled={busy !== null} onClick={() => act(`f${snapshot!.snapshot}`, () => agent.revertFile(snapshot!.snapshot))}>Undo</button>
            )}
          </li>
        ))}
      </ul>
      {entries === null && <p className="kx-agent-changes-meta">Reading the library’s history…</p>}
    </div>
  );
}
