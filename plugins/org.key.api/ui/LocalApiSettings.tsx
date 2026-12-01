// Settings › Local API (org.key.api): the server switch, the clients (each a caller with grants,
// docs/architecture/plugins.md §8) and the sheet-free form that issues a client's token.
import { useEffect, useState } from "react";
import { Group, Row } from "../../../apps/key-office/apps/key/src/renderer/Settings";
import type { WorkspaceSummary } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { localApiActions } from "./actions";
import { OS_SERVICES, SEALED_OS_SERVICES, type ApiClient, type ApiClientActivity, type LocalApiSettingsBridge, type LocalApiStatus, type OsService } from "./api";
import type { CallerActivity } from "../../../apps/key-office/apps/key/src/shared/kernel";
import "./local-api-settings.css";

const SERVICE_LABELS: Record<OsService, string> = {
  dialogs: "Open and save dialogs",
  dragOut: "Drag files out",
  share: "Share menu",
  mail: "Compose mail",
  notifications: "Notifications",
  openWith: "Open files in other apps",
  systemServices: "macOS Services",
};

function since(iso: string, now = Date.now()): string {
  const minutes = Math.round((now - Date.parse(iso)) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours} h ago` : new Date(iso).toLocaleDateString();
}

/** One line on what a client may do. */
function grantSummary(client: ApiClient, workspaces: WorkspaceSummary[]): string {
  const { grant } = client;
  const access = grant.readOnly ? "Read only" : grant.preapprovedDestructive ? "Reads and writes, destructive without asking" : "Reads and writes";
  const where = grant.workspaceIds === null ? "All workspaces" : grant.workspaceIds.map((id) => workspaces.find((w) => w.id === id)?.name ?? id).join(", ") || "No workspaces";
  const actions = grant.actionNames === null ? null : `${grant.actionNames.length} action ${grant.actionNames.length === 1 ? "rule" : "rules"}`;
  return [access, where, actions].filter(Boolean).join(" · ");
}

const VIA: Record<string, string> = { rest: "REST", mcp: "MCP", events: "Events", agent: "Agent" };
const OUTCOME: Record<CallerActivity["outcome"], string> = { ok: "Done", error: "Failed", declined: "You declined", refused: "Refused", asked: "Asked you", running: "Running" };
const CODES: Record<string, string> = {
  scope_denied: "outside its grant", plugin_disabled: "plugin off", unauthorized: "revoked", invalid_params: "invalid input",
  target_unavailable: "unavailable", execution_failed: "failed", confirmation_required: "not approved",
};

function clock(at: number, now = Date.now()): string {
  const date = new Date(at);
  const time = date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return now - at < 86_400_000 && new Date(now).getDate() === date.getDate() ? time : `${date.toLocaleDateString([], { month: "short", day: "numeric" })}, ${time}`;
}

/** A client's recent calls over REST, MCP and the CLI, from the kernel's audit log. */
function RecentActivity({ entries, workspaces }: { entries?: CallerActivity[]; workspaces: WorkspaceSummary[] }) {
  if (!entries) return <div className="kx-local-api-activity" aria-busy="true"><p className="kx-local-api-activity-empty">Loading…</p></div>;
  return (
    <div className="kx-local-api-activity" role="region" aria-label="Recent activity">
      {!entries.length && <p className="kx-local-api-activity-empty">No calls yet.</p>}
      {entries.length > 0 && (
        <ol>
          {entries.map((entry) => {
            const workspace = entry.workspaceId ? workspaces.find((w) => w.id === entry.workspaceId)?.name ?? entry.workspaceId : undefined;
            const reason = entry.code ? CODES[entry.code] ?? entry.code.replaceAll("_", " ") : undefined;
            return (
              <li key={entry.seq}>
                <time dateTime={new Date(entry.at).toISOString()}>{clock(entry.at)}</time>
                <code title={entry.action}>{entry.action}</code>
                <span className="kx-local-api-activity-where">{[entry.via && VIA[entry.via], workspace].filter(Boolean).join(" · ")}</span>
                <span className={`kx-local-api-outcome kx-local-api-outcome-${entry.outcome}`}>{OUTCOME[entry.outcome]}{reason && entry.outcome !== "ok" ? `, ${reason}` : ""}</span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

function ConnectionState({ activity }: { activity?: ApiClientActivity }) {
  if (activity?.streams) return <span className="kx-local-api-state kx-local-api-live">Connected</span>;
  if (activity?.lastSeenAt) return <span className="kx-local-api-state">Last request {since(activity.lastSeenAt)}</span>;
  return <span className="kx-local-api-state">Not connected</span>;
}

export default function LocalApiSettings({ workspaces, workspaceId, api = localApiActions(workspaceId) }: { workspaces: WorkspaceSummary[]; workspaceId?: string; api?: LocalApiSettingsBridge }) {
  const [status, setStatus] = useState<LocalApiStatus>();
  const [enabled, setEnabled] = useState(false), [port, setPort] = useState("47616");
  const [name, setName] = useState(""), [readOnly, setReadOnly] = useState(true), [preapproved, setPreapproved] = useState(false);
  const [allWorkspaces, setAllWorkspaces] = useState(false), [selected, setSelected] = useState<string[]>(workspaces[0] ? [workspaces[0].id] : []);
  const [actions, setActions] = useState(""), [roots, setRoots] = useState(""), [services, setServices] = useState<OsService[]>([]), [links, setLinks] = useState(false);
  const [shown, setShown] = useState<string>(), [activity, setActivity] = useState<Record<string, CallerActivity[]>>({});
  const toggleActivity = (id: string) => {
    if (shown === id) { setShown(undefined); return; }
    setShown(id);
    api?.activity?.(id).then((entries) => setActivity((old) => ({ ...old, [id]: entries }))).catch((cause) => setError(cause instanceof Error ? cause.message : String(cause)));
  };
  const [adding, setAdding] = useState(false), [token, setToken] = useState<string>(), [copied, setCopied] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState<string>();
  const applyStatus = (next: LocalApiStatus) => { setStatus(next); setEnabled(next.configuration.enabled); setPort(String(next.configuration.port)); };
  useEffect(() => {
    let live = true;
    api?.status().then((next) => { if (live) applyStatus(next); }).catch((cause) => { if (live) setError(String(cause)); });
    return () => { live = false; };
  }, [api]);
  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true); setError(undefined);
    try { await action(); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setBusy(false); }
  };
  const lines = (text: string) => [...new Set(text.split("\n").map((line) => line.trim()).filter(Boolean))];
  if (!api) return <p className="kx-settings-footnote">Local API controls are unavailable in this view.</p>;
  const clients = status?.clients ?? [];
  return (
    <div className="kx-local-api">
      <Group title="Server" footer="Agents, MCP clients and the key command-line tool connect on this Mac only, each with its own token.">
        <form onSubmit={(event) => { event.preventDefault(); void run(async () => applyStatus(await api.configure({ enabled, port: Number(port) }))); }}>
          <fieldset disabled={busy}>
            <Row label="Allow local connections" detail={status?.listening ? `Listening on 127.0.0.1:${status.configuration.port}` : "The server is off"}>
              <input aria-label="Allow local connections" type="checkbox" className="kx-switch" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
            </Row>
            <Row label="Port">
              <input aria-label="Local API port" className="kx-local-api-port" type="number" min="1" max="65535" step="1" required value={port} onChange={(event) => setPort(event.target.value)} />
              <button className="kx-settings-button" type="submit">Apply</button>
            </Row>
          </fieldset>
        </form>
        {status?.error && <p role="alert" className="kx-local-api-error">{status.error}</p>}
      </Group>

      <Group title={clients.length ? `Clients (${clients.length})` : "Clients"} footer={`Revoking a client ends its event streams and refuses its later requests.${api.activity ? " Activity lists each call with its outcome; Key never records what a call sent." : ""}`}>
        {!clients.length && <Row label="No clients have access" detail="Add a client to give an agent or tool its own token." />}
        {clients.map((client) => (
          <div key={client.id} className="kx-local-api-client">
            <Row label={<>{client.name}{client.kind === "cli" && <em className="kx-settings-badge">Command line</em>}<ConnectionState activity={status?.activity?.[client.id]} /></>} detail={grantSummary(client, workspaces)}>
              {api.activity && <button className="kx-settings-button" aria-expanded={shown === client.id} aria-label={`Recent activity of ${client.name}`} onClick={() => toggleActivity(client.id)}>Activity</button>}
              <button className="kx-settings-button" aria-label={`Revoke ${client.name}`} disabled={busy} onClick={() => void run(async () => { await api.revoke(client.id); setToken(undefined); applyStatus(await api.status()); })}>Revoke</button>
            </Row>
            {shown === client.id && <RecentActivity entries={activity[client.id]} workspaces={workspaces} />}
          </div>
        ))}
        {!adding && (
          <div className="kx-settings-row kx-local-api-add">
            <button className="kx-settings-button" onClick={() => { setAdding(true); setToken(undefined); }}>Add Client…</button>
          </div>
        )}
      </Group>

      {(status?.sessions?.length ?? 0) > 0 && (
        <Group title={`Agent sessions (${status!.sessions!.length})`} footer="Each running agent thread has its own connection, limited to its workspace and its folder. Stopping one revokes it and stops the thread.">
          {status!.sessions!.map((session) => {
            const workspace = workspaces.find((w) => w.id === session.workspaceId)?.name ?? session.workspaceId;
            const started = new Date(session.startedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
            const folder = session.fileRoots[0]?.split("/").filter(Boolean).pop();
            return (
              <Row key={session.id} label={session.name} detail={[workspace, `Started ${started}`, folder ? `Files in ${folder}` : "No files"].join(" · ")}>
                <button className="kx-settings-button" aria-label={`Stop ${session.name}`} disabled={busy || !api.stopSession} onClick={() => void run(async () => { await api.stopSession!(session.id); applyStatus(await api.status()); })}>Stop</button>
              </Row>
            );
          })}
        </Group>
      )}

      {token && (
        <Group title="New token" footer="Key shows a token once. Store it in the client's secret storage; you can revoke it here at any time.">
          <div className="kx-settings-row kx-local-api-token">
            <textarea aria-label="New API token" readOnly rows={1} value={token} spellCheck={false} onFocus={(event) => event.target.select()} />
            <div className="kx-settings-control">
              <button className="kx-settings-button" onClick={() => void navigator.clipboard?.writeText(token).then(() => setCopied(true))}>{copied ? "Copied" : "Copy"}</button>
              <button className="kx-settings-button kx-settings-primary" onClick={() => { setToken(undefined); setCopied(false); }}>Done</button>
            </div>
          </div>
        </Group>
      )}

      {adding && <form onSubmit={(event) => { event.preventDefault(); void run(async () => {
        const issued = await api.issue(name, { readOnly, workspaceIds: allWorkspaces ? null : selected, actionNames: actions.trim() ? lines(actions) : null, preapprovedDestructive: !readOnly && preapproved, os: services, openExternalUrl: links, fileRoots: lines(roots) });
        setToken(issued.token); setCopied(false); setName(""); setAdding(false); applyStatus(await api.status());
      }); }}>
        <fieldset disabled={busy}>
          <Group title="New client">
            <Row label="Name" detail="Shown here and when the client asks for approval.">
              <input aria-label="Client name" className="kx-local-api-field" required maxLength={128} value={name} placeholder="Research agent" onChange={(event) => setName(event.target.value)} autoComplete="off" />
            </Row>
            <Row label="Read only" detail="The client can read and navigate, but not change anything.">
              <input aria-label="Read-only access" className="kx-switch" type="checkbox" checked={readOnly} onChange={(event) => { setReadOnly(event.target.checked); setPreapproved(false); }} />
            </Row>
            <Row label="Destructive actions without asking" detail="Deleting, merging and overwriting files otherwise ask you each time.">
              <input aria-label="Destructive actions without asking" className="kx-switch" type="checkbox" checked={preapproved} disabled={readOnly} onChange={(event) => setPreapproved(event.target.checked)} />
            </Row>
          </Group>
          <Group title="Workspaces">
            <Row label="All workspaces" detail="Including workspaces you add later.">
              <input aria-label="All workspaces" className="kx-switch" type="checkbox" checked={allWorkspaces} onChange={(event) => setAllWorkspaces(event.target.checked)} />
            </Row>
            {!allWorkspaces && workspaces.map((workspace) => (
              <Row key={workspace.id} label={workspace.name} detail={workspace.root} path>
                <input aria-label={`Allow workspace ${workspace.name}`} type="checkbox" checked={selected.includes(workspace.id)} onChange={(event) => setSelected((old) => event.target.checked ? [...old, workspace.id] : old.filter((id) => id !== workspace.id))} />
              </Row>
            ))}
          </Group>
          <Group title="Permissions">
            <Row label="Actions" detail="One name or namespace per line, such as library.* or ui.tab.open. Empty allows every action.">
              <textarea aria-label="Allowed actions" className="kx-local-api-field" rows={2} value={actions} placeholder="library.*" onChange={(event) => setActions(event.target.value)} spellCheck={false} />
            </Row>
            <Row label="File folders" detail="One folder per line that Office and Finder actions may use. Empty allows no files.">
              <textarea aria-label="Office file folders" className="kx-local-api-field kx-local-api-paths" rows={2} value={roots} placeholder="/Users/you/Documents" onChange={(event) => setRoots(event.target.value)} spellCheck={false} />
            </Row>
          </Group>
          <Group title="System access" footer="Open and save dialogs and dragging files out ask you every time, whatever the client is allowed.">
            <Row label="Open web links" detail="In a browser tab of Key or the system browser.">
              <input aria-label="Allow Open web links" type="checkbox" checked={links} onChange={(event) => setLinks(event.target.checked)} />
            </Row>
            {OS_SERVICES.map((service) => (
              <Row key={service} label={<>{SERVICE_LABELS[service]}{SEALED_OS_SERVICES.includes(service) && <em className="kx-settings-badge">Asks every time</em>}</>}>
                <input aria-label={`Allow ${SERVICE_LABELS[service]}`} type="checkbox" checked={services.includes(service)} onChange={(event) => setServices((old) => event.target.checked ? [...old, service] : old.filter((s) => s !== service))} />
              </Row>
            ))}
          </Group>
          <div className="kx-local-api-actions">
            <button className="kx-settings-button" type="button" onClick={() => setAdding(false)}>Cancel</button>
            <button className="kx-settings-button kx-settings-primary" type="submit" disabled={!name.trim()}>Create token</button>
          </div>
        </fieldset>
      </form>}
      {error && <p role="alert" className="kx-local-api-error">{error}</p>}
    </div>
  );
}
