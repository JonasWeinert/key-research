import { ShellTabControlsSpecimen } from "./action-shell-controls-specimen";
import { createRoot } from "react-dom/client";
import FillSheet from "./FillSheet";
import WorkspaceSettings from "./WorkspaceSettings";
import { createActionControlsHost, controlRun, controlWorkspace, controlRecord } from "./action-controls-specimen-model";
import WorkspaceContent from "./WorkspaceContent";
// As index.tsx: first-party plugins register their views (the record page is the databases plugin's).
import.meta.glob("./plugins/*.tsx", { eager: true });
import { installActionSpecimenHost } from "./action-specimen-builders";
import { specimenInfo, specimenSettings, specimenWorkspace } from "./action-specimen-model";
import { GlobalDrawerHost } from "./GlobalDrawer";
import "./chrome-tokens.css";
import "@key/design-system/styles.css";
import "./design-shell.css";
import "./native.css";
import "./chrome.css";
import "./shell.css";
import "./mac-shell.css";
import "./menu.css";
import "./action-specimen.css";

const query = new URLSearchParams(location.search), surface = query.get("surface") ?? "workspace-general";
if (!["workspace-general", "workspace-indexing", "fill-gallery", "fill-review", "record-page", "shell-tabs"].includes(surface)) throw Error("Unknown control specimen surface");
document.documentElement.dataset.theme = query.get("theme") === "dark" ? "dark" : "light";
const host = createActionControlsHost(), noop = () => {};
installActionSpecimenHost(host);
(window as unknown as { actionSpecimenHost: unknown }).actionSpecimenHost = host;
createRoot(document.getElementById("root")!).render(<main className="key-shell key-ui-root b1-specimen">
  {surface === "shell-tabs" ? <ShellTabControlsSpecimen bridge={host.key} />
    : surface === "record-page"
    ? <WorkspaceContent viewId="control-view" spec={{ section: "record", workspaceId: specimenWorkspace, record: controlRecord }} visible tabs={{ tabs: [], activeTabId: "control-tab", activeViewId: "control-view" }} />
    : surface.startsWith("workspace-")
    ? <WorkspaceSettings section={surface === "workspace-indexing" ? "indexing" : "workspace"} onSection={noop} workspaceId={specimenWorkspace} onWorkspace={noop} invoke={host.invoke} workspaces={[controlWorkspace]} settings={specimenSettings} info={specimenInfo} onSettings={noop} onClose={noop} onWorkspacesChanged={noop} onRemoved={noop} />
    : <FillSheet invoke={host.invoke} workspaceId={specimenWorkspace} targets={[]} runId={surface === "fill-review" ? controlRun.id : undefined} onSaved={noop} onClose={noop} />}
  <GlobalDrawerHost />
</main>);
