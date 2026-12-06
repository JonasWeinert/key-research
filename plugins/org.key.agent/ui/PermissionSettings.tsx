// Settings › Agent permissions (permissions.html §2): Ask / Allow / Never per kind of action
// for the workspace, with presets; the Granted list, every standing grant across threads and
// workspaces with Revoke; and the recent decisions. Reading never asks; permanent actions
// can't be allowed without asking.
import { useCallback, useEffect, useMemo, useState } from "react";
import { KIND_LABEL } from "./Approval";
import { relativeTime } from "./model";
import { ruleWords } from "./labels";
import { agentApi, type PermissionKind, type PermissionLevel, type PermissionPreset, type PermissionView } from "./useAgent";
import "./agent-perms.css";

const KINDS: PermissionKind[] = ["library", "notes", "files", "commands", "tools", "permanent"];
const LEVELS: { id: PermissionLevel; label: string }[] = [{ id: "ask", label: "Ask" }, { id: "allow", label: "Allow" }, { id: "never", label: "Never" }];
const PRESETS: { id: PermissionPreset; label: string; title: string }[] = [
  { id: "careful", label: "Careful", title: "Everything but reading asks first" },
  { id: "balanced", label: "Balanced", title: "Library changes (which Undo puts back) go ahead; the rest asks" },
  { id: "trusting", label: "Trusting", title: "Only permanent actions ask" },
];
const DECISION: Record<string, string> = { allowOnce: "Allowed once", allowThread: "Allowed for the thread", allowWorkspace: "Allowed always", deny: "Declined" };
const VIA: Record<string, string> = { you: "by you", thread: "by the thread’s grant", workspace: "by the workspace’s grant", settings: "by Settings", never: "by Settings (never)" };
const ago = (at: number | null) => { if (!at) return "never"; const r = relativeTime(at); return r === "Now" ? "just now" : /\d$/.test(r) ? r : `${r} ago`; };

export function PermissionSettings({ workspaceId }: { workspaceId: string }) {
  const api = useMemo(agentApi, []);
  const [view, setView] = useState<PermissionView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(() => {
    if (!api?.permissions) return;
    api.permissions(workspaceId).then((v) => { setView(v); setError(null); }, (e: Error) => setError(e.message));
  }, [api, workspaceId]);
  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => api?.onEvent(({ event }) => {
    if (event.type === "permissions.changed" || event.type === "approval.rule" || event.type === "approval.rule.revoked") refresh();
  }), [api, refresh]);
  const change = (next: { kind: PermissionKind; level: PermissionLevel } | { preset: PermissionPreset }) => {
    api?.setPermission?.(workspaceId, next).then(setView, (e: Error) => setError(e.message));
  };
  const revoke = (grantId: string) => { api?.revokeGrant?.(grantId).then(refresh, (e: Error) => setError(e.message)); };
  if (!api?.permissions) return <p className="kx-agent-perms-note">Agent permissions are not available in this window.</p>;
  if (!view) return <p className="kx-agent-perms-note">{error ?? "Loading…"}</p>;
  const grants = view.grants;
  return (
    <div className="kx-agent-perms">
      <section>
        <h3>What agents may do in this workspace</h3>
        <p className="kx-agent-perms-note">Reading your library, notes and files never asks. Every change is recorded and can be undone from the thread.</p>
        <div className="kx-agent-perms-presets" role="group" aria-label="Presets">
          {PRESETS.map((p) => (
            <button key={p.id} type="button" className="kx-agent-chip-toggle" aria-pressed={view.preset === p.id} title={p.title} onClick={() => change({ preset: p.id })}>{p.label}</button>
          ))}
        </div>
        <div className="kx-agent-perms-table">
          {KINDS.map((kind) => (
            <div key={kind} className="kx-agent-perms-row">
              <span><span>{KIND_LABEL[kind].title}</span><small>{KIND_LABEL[kind].detail}</small></span>
              <div className="kx-agent-segmented" role="radiogroup" aria-label={KIND_LABEL[kind].title}>
                {LEVELS.map((level) => (
                  <button key={level.id} type="button" role="radio" aria-checked={view.policy[kind] === level.id} aria-pressed={view.policy[kind] === level.id}
                    className={level.id === "never" ? "is-never" : undefined}
                    disabled={kind === "permanent" && level.id === "allow"} title={kind === "permanent" && level.id === "allow" ? "Permanent actions always ask" : undefined}
                    onClick={() => change({ kind, level: level.id })}>{level.label}</button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>
      <section>
        <h3>Granted</h3>
        <p className="kx-agent-perms-note">What you allowed from a request, for one thread or always in a workspace. Revoke it and the agent asks again, saying why.</p>
        {grants.length ? (
          <ul className="kx-agent-perms-list">
            {grants.map((g) => (
              <li key={g.id}>
                <span>
                  <span>{ruleWords(g.label)}</span>
                  <small>{g.scope === "workspace" ? (g.workspaceId === workspaceId ? "This workspace" : "Another workspace") : `Thread: ${g.threadTitle ?? "untitled"}`} · granted {ago(g.grantedAt)} · last used {ago(g.lastUsedAt)}</small>
                </span>
                <button type="button" className="kx-agent-button is-small" onClick={() => revoke(g.id)}>Revoke</button>
              </li>
            ))}
          </ul>
        ) : <div className="kx-agent-perms-list kx-agent-perms-empty">Nothing granted beyond the table above.</div>}
      </section>
      <section>
        <h3>Recent decisions</h3>
        {view.decisions.length ? (
          <ul className="kx-agent-perms-list">
            {view.decisions.slice(0, 25).map((d, i) => (
              <li key={`${d.at}:${i}`}>
                <span>
                  <span className={d.decision === "deny" ? "is-deny" : undefined}>{DECISION[d.decision] ?? d.decision}: {ruleWords(d.title)}</span>
                  <small>{VIA[d.via] ?? d.via} · {d.threadTitle ?? "a thread"} · {ago(d.at)}</small>
                </span>
              </li>
            ))}
          </ul>
        ) : <div className="kx-agent-perms-list kx-agent-perms-empty">No decisions yet.</div>}
      </section>
      {error && <p className="kx-agent-perms-note" role="alert">{error}</p>}
    </div>
  );
}

export default PermissionSettings;
