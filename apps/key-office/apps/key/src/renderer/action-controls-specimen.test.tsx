// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("./GlobalDrawer", () => ({ GlobalDrawer: ({ children }: { children: React.ReactNode }) => children }));
import { ShellTabControlsSpecimen } from "./action-shell-controls-specimen";
import WorkspaceSettings from "./WorkspaceSettings";
import { seam } from "./contributions/seams";
import type { FillUi } from "../../../../../../plugins/org.key.fill/ui/api";
import { createActionControlsHost, controlRun, controlWorkspace, controlRecord } from "./action-controls-specimen-model";
import WorkspaceContent from "./WorkspaceContent";
import { unnamedControls } from "./a11y/names";
// Record pages are the databases and library plugins' views.
import "../../../../../../plugins/org.key.databases/ui/index";
import "../../../../../../plugins/org.key.library/ui/index";
import { specimenInfo, specimenSettings, specimenWorkspace } from "./action-specimen-model";

// The fill sheet, from org.key.fill (loaded with the plugin index).
const FillSheetOf = (props: import("react").ComponentProps<FillUi["Sheet"]>) => {
  const Sheet = seam<FillUi>("org.key.fill.ui")?.Sheet;
  return Sheet ? <Sheet {...props} /> : null;
};

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root, container: HTMLDivElement;
beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value() {} });
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  Object.defineProperty(window, "matchMedia", { configurable: true, value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.useRealTimers(); });
it.each(["workspace-general", "workspace-indexing", "fill-gallery", "fill-review", "record-page", "shell-tabs"])("loads supplemental %s from actual controls with no unexpected calls", async surface => {
  const host = createActionControlsHost(), noop = () => {};
  (window as unknown as { key: unknown }).key = host.key;
  await act(async () => root.render(surface === "shell-tabs" ? <ShellTabControlsSpecimen bridge={host.key} /> : surface === "record-page"
    ? <WorkspaceContent viewId="control-view" spec={{ section: "record", workspaceId: specimenWorkspace, record: controlRecord }} visible tabs={{ tabs: [], activeTabId: "control-tab", activeViewId: "control-view" }} />
    : surface.startsWith("workspace-")
    ? <WorkspaceSettings section={surface === "workspace-indexing" ? "indexing" : "workspace"} onSection={noop} workspaceId={specimenWorkspace} onWorkspace={noop} invoke={host.invoke} workspaces={[controlWorkspace]} settings={specimenSettings} info={specimenInfo} onSettings={noop} onClose={noop} onWorkspacesChanged={noop} onRemoved={noop} />
    : <FillSheetOf invoke={host.invoke} workspaceId={specimenWorkspace} targets={[]} runId={surface === "fill-review" ? controlRun.id : undefined} onSaved={noop} onClose={noop} />));
  const text = { "workspace-general": "Works added from a source", "workspace-indexing": "2 PDFs use an older analysis", "fill-gallery": "Start from a recipe", "fill-review": "Memory, sleep and learning", "record-page": "Revision 4", "shell-tabs": "Research questions" }[surface];
  expect(container.textContent).toContain(text);
  // F10: every control the surface draws has a name a screen reader can say.
  expect(unnamedControls(container)).toEqual([]);
  expect(host.unexpected).toEqual([]);
  expect(host.calls.every(call => call.workspaceId === specimenWorkspace)).toBe(true);
  if (surface !== "shell-tabs") expect(host.actionCalls.length).toBeGreaterThan(0);
});
