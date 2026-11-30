// The agent where the app shows it: the shell's agent sidebar panel and the agent window
// (index.html#agent, opened by main/agent/plugin.ts); renderer/plugins/agent.tsx contributes both.
import { useEffect, useState } from "react";
import "./agent.css";
import { AgentPanel, AgentWindow } from "./AgentViews";
import { agentApi, useAgent, type AgentApi, type AgentViewContext } from "./useAgent";

export const AGENT_SIDEBAR_WIDTH = 360;

export function AgentSidebar({ api, context, onClose }: { api: AgentApi; context: AgentViewContext; onClose: () => void }) {
  const agent = useAgent(api, context, { remember: true });
  return (
    <div className="kx-agent-dock" style={{ width: AGENT_SIDEBAR_WIDTH }}>
      <AgentPanel agent={agent} onClose={onClose} onOpenWindow={() => void api.openWindow(context.workspaceId, agent.selected)} />
    </div>
  );
}

/** `#view/agent/<workspace>/<thread>` */
const fromHash = () => {
  const [, , workspaceId = "", threadId = ""] = location.hash.split("/").map(decodeURIComponent);
  return { workspaceId, threadId };
};

function WindowSurface({ api }: { api: AgentApi }) {
  const [{ workspaceId, threadId }] = useState(fromHash);
  const [context] = useState<AgentViewContext>(() => ({ workspaceId, view: "agent", documentKind: null, activeResourceId: null, selection: null }));
  const agent = useAgent(api, context);
  useEffect(() => { if (threadId) void agent.open(threadId); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <AgentWindow agent={agent} />;
}

export function AgentWindowPage() {
  const api = agentApi();
  return api ? <WindowSurface api={api} /> : null;
}
