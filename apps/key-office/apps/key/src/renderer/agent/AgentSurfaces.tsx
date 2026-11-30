// The agent where the app shows it: the shell's right sidebar and the agent window
// (index.html#agent, opened by main/agent-ipc.ts).
import { useEffect } from "react";
import "./agent.css";
import { AgentPanel, AgentWindow } from "./AgentViews";
import { agentApi, useAgent, type AgentApi, type AgentViewContext } from "./useAgent";

export const AGENT_SIDEBAR_WIDTH = 360;

export function AgentSidebar({ api, context, onClose }: { api: AgentApi; context: AgentViewContext; onClose: () => void }) {
  const agent = useAgent(api, context);
  return (
    <div className="kx-agent-dock" style={{ width: AGENT_SIDEBAR_WIDTH }}>
      <AgentPanel agent={agent} onClose={onClose} onOpenWindow={() => void api.openWindow(context.workspaceId, agent.selected)} />
    </div>
  );
}

const [, hashWorkspace = "", hashThread = ""] = location.hash.split("/").map(decodeURIComponent);
const windowContext: AgentViewContext = { workspaceId: hashWorkspace, view: "agent", documentKind: null, activeResourceId: null, selection: null };

function WindowSurface({ api }: { api: AgentApi }) {
  const agent = useAgent(api, windowContext);
  useEffect(() => { if (hashThread) void agent.open(hashThread); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <AgentWindow agent={agent} />;
}

export default function AgentWindowPage() {
  const api = agentApi();
  return api ? <WindowSurface api={api} /> : null;
}
