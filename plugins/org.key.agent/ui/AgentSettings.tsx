// Settings › Agents, the agent's section (org.key.agent): the default agent and model, the
// ACP command, where the agent opens and its shortcut, what it sees and never sees, the
// permissions new threads start with, standing instructions and the working folder of each
// workspace, and how threads are kept. Key's own AI follows it (org.key.ai's section).
import { useEffect, useMemo, useState, type ComponentType } from "react";
import { Button, Select } from "@key/design-system";
import { Group, Row } from "../../../apps/key-office/apps/key/src/renderer/Settings";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { shortcutLabel } from "../../../apps/key-office/apps/key/src/renderer/contributions/shortcuts";
import { ACCESS_LABEL, PROVIDER_LABEL, type Access, type ProviderId, type ProviderStatus, type ThreadSummary } from "./model";
import { modelChoices } from "./models";
import { acpCommand } from "./Setup";
import { defaultAccess, defaultModel, defaultProvider, rememberChoice, setDefaultAccess, type AgentApi } from "./useAgent";
import {
  neverShare, notifyWhen, ownSetup, placementChoice, PLACEMENT_LABEL, retentionDays, sees, setNeverShare, setNotifyWhen, setPlacementChoice, setRetentionDays,
  setOwnSetup, setSees, setStepsExpanded, setInstructions, instructions, setWorkingFolder, setWorkspaceInstructions, stepsExpanded, usePrefs, workingFolder,
  workspaceInstructions, type Notify, type PlacementChoice,
} from "./agent-prefs";
import "./agent-settings.css";

const ACP_KEY = "key.agent.acp.command";

// The permissions table comes from PermissionSettings.tsx when it is there (the permissions
// work adds it); until then the per-thread default below stands alone.
type PermissionProps = { workspaceId: string };
const permissionModules = import.meta.glob<{ PermissionSettings?: ComponentType<PermissionProps> }>("./PermissionSettings.tsx");
function PermissionTable({ workspaceId }: PermissionProps) {
  const [Table, setTable] = useState<ComponentType<PermissionProps> | null>(null);
  useEffect(() => {
    const load = Object.values(permissionModules)[0];
    let live = true;
    load?.().then((m) => { if (live && m.PermissionSettings) setTable(() => m.PermissionSettings!); }, () => undefined);
    return () => { live = false; };
  }, []);
  return Table ? <Table workspaceId={workspaceId} /> : null;
}

const RETENTION: { days: number; label: string }[] = [
  { days: 0, label: "Always" }, { days: 7, label: "1 week" }, { days: 30, label: "30 days" }, { days: 90, label: "90 days" }, { days: 365, label: "1 year" },
];
const NOTIFY: Record<Notify, string> = { background: "When Key is in the background", always: "Always", never: "Never" };

type Workspace = { id: string; name: string };

export function AgentSettings({ api, workspaceId, workspaces, onSection }: {
  api: Pick<AgentApi, "providers" | "installHelp"> & Partial<Pick<AgentApi, "threads" | "remove">>;
  workspaceId?: string; workspaces?: readonly Workspace[]; onSection?: (section: string) => void;
}) {
  usePrefs();
  const [providers, setProviders] = useState<ProviderStatus[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [access, setAccess] = useState<Access>(defaultAccess);
  const [provider, setProvider] = useState<ProviderId | null>(defaultProvider);
  const [model, setModel] = useState<string | null>(() => (provider ? defaultModel(provider) : null));
  const [acp, setAcp] = useState(() => acpCommand().join(" "));
  const [threads, setThreads] = useState<ThreadSummary[] | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [workspace, setWorkspace] = useState(workspaceId ?? workspaces?.[0]?.id ?? "");
  useEffect(() => { if (!workspace && workspaces?.[0]) setWorkspace(workspaces[0].id); }, [workspace, workspaces]);
  useEffect(() => {
    let live = true;
    api.providers().then((list) => { if (live) setProviders(list); }, (cause: Error) => { if (live) setError(cause.message); });
    api.threads?.().then((list) => { if (live) setThreads(list); }, () => undefined);
    return () => { live = false; };
  }, [api]);

  const installed = (providers ?? []).filter((p) => p.available || p.id === "acp");
  const choices = useMemo(() => (provider ? modelChoices(provider, threads ?? []) : []), [provider, threads]);
  const choose = (next: ProviderId | null, nextModel: string | null) => {
    setProvider(next); setModel(nextModel);
    if (next) rememberChoice(next, nextModel);
  };
  const clearAll = async () => {
    if (!api.remove || !threads) return;
    for (const t of threads) await api.remove(t.id).catch(() => undefined);
    setConfirmClear(false);
    setThreads(await api.threads?.().catch(() => []) ?? []);
  };
  const named = workspaces?.find((w) => w.id === workspace)?.name ?? "this workspace";
  const shown = sees();
  const placement = placementChoice();

  return (
    <section className="kx-agent-settings" aria-labelledby="kx-agent-settings-title">
      <h2 id="kx-agent-settings-title" className="kx-agent-settings-title">Agents</h2>
      <p className="kx-agent-settings-intro">Coding agents installed on this Mac, working in your library with Key’s tools.</p>

      <Group title="Agents" footer="Key runs the agents installed on this Mac, each with your own sign-in. Nothing is sent anywhere until you write in a thread.">
        {error && <Row label="Agents could not be checked" detail={error} />}
        {!providers && !error && <Row label="Looking for installed agents…" />}
        {providers?.map((p) => (
          <Row
            key={p.id}
            label={p.label}
            detail={p.id === "acp" ? "Any Agent Client Protocol agent, with the command below" : p.available ? `Version ${p.version ?? "unknown"}${p.path ? ` · ${p.path}` : ""}` : p.problem ?? "Not installed"}
          >
            {p.install && p.id !== "acp" && !p.available && <Button onClick={() => void api.installHelp(p.install!.url)}>Setup guide</Button>}
          </Row>
        ))}
      </Group>

      <Group title="Default agent and model" footer="New threads start with these; the composer’s menu changes them for one thread.">
        <Row label="Agent">
          <Select aria-label="Default agent" value={provider ?? ""} onChange={(e) => { const next = (e.target.value || null) as ProviderId | null; choose(next, next ? defaultModel(next) : null); }}>
            <option value="">Ask each time</option>
            {(installed.length ? installed : (providers ?? [])).map((p) => <option key={p.id} value={p.id}>{PROVIDER_LABEL[p.id]}</option>)}
          </Select>
        </Row>
        {provider && provider !== "acp" && (
          <Row label="Model">
            <Select aria-label="Default model" value={model ?? ""} onChange={(e) => choose(provider, e.target.value || null)}>
              {choices.map((c) => <option key={c.model ?? ""} value={c.model ?? ""}>{c.label}</option>)}
            </Select>
          </Row>
        )}
      </Group>

      <Group title="ACP command" footer="Agents that speak the Agent Client Protocol (Gemini CLI, Goose and others) start with this command line.">
        <Row label="Command">
          <input className="kx-agent-settings-field" value={acp} placeholder="gemini --experimental-acp" spellCheck={false} aria-label="ACP command"
            onChange={(e) => { setAcp(e.target.value); try { localStorage.setItem(ACP_KEY, e.target.value); } catch { /* private mode */ } }} />
        </Row>
      </Group>

      <Group title="Where it opens" footer={PLACEMENT_LABEL[placement].detail}>
        <Row label="Open the agent">
          <Select aria-label="Where the agent opens" value={placement} onChange={(e) => setPlacementChoice(e.target.value as PlacementChoice)}>
            {(Object.keys(PLACEMENT_LABEL) as PlacementChoice[]).map((key) => <option key={key} value={key}>{PLACEMENT_LABEL[key].title}</option>)}
          </Select>
        </Row>
        <Row label="Shortcut" detail={shortcutDetail()}>
          {onSection && <Button onClick={() => onSection("keyboard")}>Change…</Button>}
        </Row>
      </Group>

      <Group title="What it sees" footer="The composer shows each as a chip you can remove for one message. Items with a tag or in a collection below are never shared, wherever you are.">
        <Row label="The view you are in" detail="Library, a source, a note or a document, and the tools that fit it">
          <input type="checkbox" aria-label="Share the view" checked={shown.view} onChange={(e) => setSees({ view: e.target.checked })} />
        </Row>
        <Row label="What you selected" detail="The rows, cards or text selected when you write">
          <input type="checkbox" aria-label="Share the selection" checked={shown.selection} onChange={(e) => setSees({ selection: e.target.checked })} />
        </Row>
        <NeverShareRows workspaceId={workspace || workspaceId} />
      </Group>

      <Group title="Permissions" footer={ACCESS_LABEL[access].detail}>
        <Row label="New threads start with" detail="What the agent may do in its folder without asking">
          <Select aria-label="Permissions for new threads" value={access} onChange={(e) => { const next = e.target.value as Access; setAccess(next); setDefaultAccess(next); }}>
            {(Object.keys(ACCESS_LABEL) as Access[]).map((key) => <option key={key} value={key}>{ACCESS_LABEL[key].title}</option>)}
          </Select>
        </Row>
      </Group>
      {(workspace || workspaceId) && <PermissionTable workspaceId={workspace || workspaceId!} />}

      <Group title="Standing instructions" footer="Every new thread is told these first: Key’s for all workspaces, then the workspace’s own.">
        <Row label="For every workspace">
          <textarea className="kx-agent-settings-text" rows={3} aria-label="Standing instructions for every workspace" placeholder="Cite with the library’s keys. Ask before changing a note." value={instructions()} onChange={(e) => setInstructions(e.target.value)} />
        </Row>
        {workspaces && workspaces.length > 1 && (
          <Row label="Workspace">
            <Select aria-label="Workspace" value={workspace} onChange={(e) => setWorkspace(e.target.value)}>
              {workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </Select>
          </Row>
        )}
        {workspace && (
          <Row label={`For ${named}`}>
            <textarea className="kx-agent-settings-text" rows={3} aria-label={`Standing instructions for ${named}`} value={workspaceInstructions(workspace)} onChange={(e) => setWorkspaceInstructions(workspace, e.target.value)} />
          </Row>
        )}
      </Group>

      {workspace && (
        <Group title="Working folder" footer="Where a new thread in this workspace runs, reads and writes files. Files elsewhere are refused.">
          <Row label={named} detail={workingFolder(workspace) || "A folder Key keeps for this workspace"} path={!!workingFolder(workspace)}>
            <Button onClick={() => void shellUi.choosePath({ mode: "folder", title: `Working folder for ${named}`, defaultPath: workingFolder(workspace) || undefined }).then((path) => path && setWorkingFolder(workspace, path)).catch(() => undefined)}>Choose…</Button>
            {workingFolder(workspace) && <Button onClick={() => setWorkingFolder(workspace, "")}>Reset</Button>}
          </Row>
        </Group>
      )}

      <Group title="Threads" footer="Threads are kept on this Mac. A thread older than the time you keep them is deleted when Key next opens.">
        <Row label="Keep threads">
          <Select aria-label="Keep threads" value={String(retentionDays())} onChange={(e) => setRetentionDays(Number(e.target.value))}>
            {RETENTION.map((r) => <option key={r.days} value={r.days}>{r.label}</option>)}
          </Select>
        </Row>
        <Row label="Show steps expanded" detail="The “worked for …” line opens into each step">
          <input type="checkbox" aria-label="Show steps expanded" checked={stepsExpanded()} onChange={(e) => setStepsExpanded(e.target.checked)} />
        </Row>
        <Row label="Notify me" detail="When a thread finishes or needs you">
          <Select aria-label="Notify me" value={notifyWhen()} onChange={(e) => setNotifyWhen(e.target.value as Notify)}>
            {(Object.keys(NOTIFY) as Notify[]).map((key) => <option key={key} value={key}>{NOTIFY[key]}</option>)}
          </Select>
        </Row>
        {api.remove && (
          <Row label="Clear all threads" detail={threads ? (threads.length === 1 ? "1 thread" : `${threads.length} threads`) : undefined}>
            {confirmClear ? (
              <>
                <Button onClick={() => setConfirmClear(false)}>Cancel</Button>
                <Button className="kx-agent-settings-danger" onClick={() => void clearAll()}>Delete {threads?.length ?? 0}</Button>
              </>
            ) : (
              <Button disabled={!threads?.length} onClick={() => setConfirmClear(true)}>Clear all…</Button>
            )}
          </Row>
        )}
      </Group>

      <Group title="Claude Code" footer="Off: Claude Code starts with only Key’s tools, which keeps it focused and each turn smaller. On: your own plugins, MCP servers and settings load too.">
        <Row label="Use my Claude Code setup" detail="Your plugins, MCP servers and user settings in new threads">
          <input type="checkbox" aria-label="Use my Claude Code setup" checked={ownSetup()} onChange={(e) => setOwnSetup(e.target.checked)} />
        </Row>
      </Group>

      <Group title="Key’s tools" footer="Each thread gets its own connection to Key, limited to its workspace and its folder and closed when the thread stops. Running threads are listed in Settings › Local API & command line.">
        <Row label="What the agent can use" detail="Reading, searching, notes, tags and collections up front; any other action of Key’s through Find and Run." />
        <Row label="Changes" detail="Reading in the workspace never asks. Every change to your library or documents asks on the thread first. Moving to another view withdraws a question you have not answered." />
        <Row label="Files" detail="Only in the thread’s folder: documents and files elsewhere are refused." />
        <Row label="Open and save dialogs" detail="Always ask in Key, whatever the thread’s permissions." />
      </Group>
    </section>
  );
}

/** The agent's shortcuts as the person has them now (their keymap, else the manifest's defaults). */
function shortcutDetail(): string {
  const show = shortcutLabel("agent.panel.toggle");
  const tab = shortcutLabel("agent.thread.newTab");
  return [`Show agent ${show ?? "(no shortcut)"}`, `a new thread in a tab ${tab ?? "(no shortcut)"}`].join(", ");
}

/** The never-share list: tags typed in, collections picked from the workspace's. */
function NeverShareRows({ workspaceId }: { workspaceId?: string }) {
  const list = neverShare();
  const [tag, setTag] = useState("");
  const [collections, setCollections] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    if (!workspaceId) return;
    let live = true;
    libraryAction("library.collection.list", { workspaceId } as never).then((all) => { if (live) setCollections((all as { id: string; name: string }[]).map((c) => ({ id: c.id, name: c.name }))); }, () => undefined);
    return () => { live = false; };
  }, [workspaceId]);
  const addTag = () => {
    const name = tag.trim().replace(/^#/, "");
    if (name && !list.tags.includes(name)) setNeverShare({ ...list, tags: [...list.tags, name] });
    setTag("");
  };
  const free = collections.filter((c) => !list.collections.some((n) => n.id === c.id));
  return (
    <>
      <Row label="Never share tags">
        <div className="kx-agent-settings-chips">
          {list.tags.map((t) => (
            <span key={t} className="kx-agent-settings-chip">#{t}<button type="button" aria-label={`Share #${t} again`} onClick={() => setNeverShare({ ...list, tags: list.tags.filter((x) => x !== t) })}><Icon name="close" size={10} /></button></span>
          ))}
          <input className="kx-agent-settings-field is-short" value={tag} placeholder="Add a tag" aria-label="Add a tag never to share" onChange={(e) => setTag(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addTag(); } }} onBlur={addTag} />
        </div>
      </Row>
      <Row label="Never share collections">
        <div className="kx-agent-settings-chips">
          {list.collections.map((c) => (
            <span key={c.id} className="kx-agent-settings-chip">{c.name}<button type="button" aria-label={`Share ${c.name} again`} onClick={() => setNeverShare({ ...list, collections: list.collections.filter((x) => x.id !== c.id) })}><Icon name="close" size={10} /></button></span>
          ))}
          {free.length > 0 && (
            <Select aria-label="Add a collection never to share" value="" onChange={(e) => { const c = free.find((x) => x.id === e.target.value); if (c) setNeverShare({ ...list, collections: [...list.collections, c] }); }}>
              <option value="">Add a collection…</option>
              {free.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          )}
        </div>
      </Row>
    </>
  );
}
