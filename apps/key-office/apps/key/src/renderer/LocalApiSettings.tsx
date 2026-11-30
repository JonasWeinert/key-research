import { useEffect, useState } from "react";
import { Group, Row } from "./Settings";
import { bridge, type WorkspaceSummary } from "./library-api";
import type { LocalApiSettingsBridge, LocalApiStatus } from "../shared/local-api";
import "./local-api-settings.css";
export default function LocalApiSettings({ workspaces, api = bridge().localApi }: { workspaces: WorkspaceSummary[]; api?: LocalApiSettingsBridge }) {
  const [status, setStatus] = useState<LocalApiStatus>();
  const [enabled, setEnabled] = useState(false), [port, setPort] = useState("47616");
  const [name, setName] = useState(""), [readOnly, setReadOnly] = useState(true), [preapproved, setPreapproved] = useState(false);
  const [allWorkspaces, setAllWorkspaces] = useState(false), [selected, setSelected] = useState<string[]>(workspaces[0] ? [workspaces[0].id] : []);
  const [actions, setActions] = useState(""), [roots, setRoots] = useState("");
  const [token, setToken] = useState<string>(), [busy, setBusy] = useState(false), [error, setError] = useState<string>();
  const applyStatus = (next: LocalApiStatus) => { setStatus(next); setEnabled(next.configuration.enabled); setPort(String(next.configuration.port)); };
  useEffect(() => { let live = true; api?.status().then(next => { if (live) applyStatus(next); }).catch(cause => { if (live) setError(String(cause)); }); return () => { live = false; }; }, [api]);
  const run = async (action: () => Promise<void>) => { if (busy) return; setBusy(true); setError(undefined); try { await action(); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setBusy(false); } };
  const lines = (text: string) => [...new Set(text.split("\n").map(line => line.trim()).filter(Boolean))];
  if (!api) return <p className="kx-settings-footnote">Local API controls are unavailable in this view.</p>;
  return <div className="kx-local-api">
    <Group title="Local API" footer="Clients connect on this Mac with a bearer token. Turn off the server to stop new requests.">
      <form onSubmit={event => { event.preventDefault(); void run(async () => applyStatus(await api.configure({ enabled, port: Number(port) }))); }}>
        <fieldset disabled={busy}>
          <Row label="Allow local connections"><input aria-label="Allow local connections" type="checkbox" className="kx-switch" checked={enabled} onChange={event => setEnabled(event.target.checked)} /></Row>
          <Row label="Port"><input aria-label="Local API port" type="number" min="1" max="65535" step="1" required value={port} onChange={event => setPort(event.target.value)} /></Row>
          <Row label={status?.listening ? `Listening on 127.0.0.1:${status.configuration.port}` : "Server is off"}><button className="kx-settings-button" type="submit">Apply</button></Row>
        </fieldset>
      </form>
      {status?.error && <p role="alert" className="kx-settings-footnote">{status.error}</p>}
    </Group>
    <Group title="Clients" footer="Revoking a client closes its event streams and refuses later requests.">
      {!status?.clients.length && <p className="kx-settings-footnote">No clients have access.</p>}
      {status?.clients.map(client => <Row key={client.id} label={client.name} detail={`${client.grant.readOnly ? "Read only" : client.grant.preapprovedWrites ? "Writes pre-approved" : "Writes ask for approval"} · ${client.grant.workspaceIds === null ? "All workspaces" : client.grant.workspaceIds.map(id => workspaces.find(w => w.id === id)?.name ?? id).join(", ") || "No workspaces"}`}>
        <button className="kx-settings-button" disabled={busy} onClick={() => void run(async () => { await api.revoke(client.id); setToken(undefined); applyStatus(await api.status()); })}>Revoke {client.name}</button>
      </Row>)}
    </Group>
    <Group title="Add a client" footer="The token is shown once. Keep it in the client's secret storage.">
      <form onSubmit={event => { event.preventDefault(); void run(async () => {
        const issued = await api.issue(name, { readOnly, workspaceIds: allWorkspaces ? null : selected, actionNames: actions.trim() ? lines(actions) : null, preapprovedWrites: !readOnly && preapproved, fileRoots: lines(roots) });
        setToken(issued.token); setName(""); applyStatus(await api.status());
      }); }}>
        <fieldset disabled={busy}>
          <Row label="Client name"><input aria-label="Client name" required maxLength={128} value={name} onChange={event => setName(event.target.value)} autoComplete="off" /></Row>
          <Row label="Read-only access"><input aria-label="Read-only access" className="kx-switch" type="checkbox" checked={readOnly} onChange={event => { setReadOnly(event.target.checked); setPreapproved(false); }} /></Row>
          <Row label="Allow writes without asking"><input aria-label="Allow writes without asking" className="kx-switch" type="checkbox" checked={preapproved} disabled={readOnly} onChange={event => setPreapproved(event.target.checked)} /></Row>
          <Row label="All workspaces"><input aria-label="All workspaces" className="kx-switch" type="checkbox" checked={allWorkspaces} onChange={event => setAllWorkspaces(event.target.checked)} /></Row>
          {!allWorkspaces && workspaces.map(workspace => <Row key={workspace.id} label={workspace.name} detail={workspace.id}><input aria-label={`Allow workspace ${workspace.name}`} type="checkbox" checked={selected.includes(workspace.id)} onChange={event => setSelected(old => event.target.checked ? [...old, workspace.id] : old.filter(id => id !== workspace.id))} /></Row>)}
          <Row label="Allowed actions" detail="One action name per line. Leave empty for all actions."><textarea aria-label="Allowed actions" rows={2} value={actions} onChange={event => setActions(event.target.value)} spellCheck={false} /></Row>
          <Row label="Office file folders" detail="One absolute folder per line. Empty allows no files. The filesystem root grants access to every file."><textarea aria-label="Office file folders" rows={2} value={roots} onChange={event => setRoots(event.target.value)} spellCheck={false} /></Row>
          <Row label="Create a bearer token"><button className="kx-settings-button" type="submit" disabled={!name.trim()}>Create token</button></Row>
        </fieldset>
      </form>
      {token && <div className="kx-local-api-token"><label>New API token<textarea aria-label="New API token" readOnly rows={2} value={token} spellCheck={false} onFocus={event => event.target.select()} /></label><button className="kx-settings-button" onClick={() => setToken(undefined)}>Done</button></div>}
    </Group>
    {error && <p role="alert" className="kx-settings-footnote">{error}</p>}
  </div>;
}
