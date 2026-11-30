// org.key.ai in the renderer: the sidebar's line for an on-device model downloading.
import { contributeHost, type AppHostContext } from "../contributions/hosts";
import { ModelProgressPill, useModelProgress } from "../model-progress";

/** The model is shared by every workspace, so any host can report it. */
function ModelProgressLine({ invoke, workspaceId, workspaces }: AppHostContext) {
  return <ModelProgressPill progress={useModelProgress(invoke, workspaceId || workspaces[0]?.id)} />;
}

contributeHost("org.key.ai", { id: "model-progress", slot: "sidebar.footer", order: 10 }, { render: (cx) => <ModelProgressLine {...cx} /> });
