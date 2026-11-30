// @vitest-environment jsdom
// The `panels` point's resizable edge: drag, keys and double-click, kept between bounds and
// remembered; the total width (what native views make room for) follows.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { contributePanel, EdgePanels, panelWidth, usePanels } from "./panels";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
let remove: (() => void) | undefined;
afterEach(() => { remove?.(); localStorage.clear(); document.body.innerHTML = ""; });

it("keeps a chosen width between its bounds", () => {
  const binding = { width: 380, minWidth: 300, maxWidth: 720, render: () => null };
  expect([panelWidth(binding, undefined), panelWidth(binding, 200), panelWidth(binding, 500.4), panelWidth(binding, 9000)]).toEqual([380, 300, 500, 720]);
  expect(panelWidth({ width: 300, render: () => null }, 500)).toBe(300);
});

it("resizes a panel by dragging, arrow keys and double-click, and remembers the width", async () => {
  remove = contributePanel("org.key.agent", { id: "test-panel", title: "Test", location: "agentSidebar", ui: { kind: "native", component: "T" } } as never,
    { width: 380, minWidth: 300, maxWidth: 720, render: () => <div className="body">panel</div> });
  localStorage.setItem("key.panel.test-panel.open", "true");
  const widths: number[] = [];
  function Shell() {
    const state = usePanels("agentSidebar", { view: "sources" });
    widths.push(state.width);
    return <EdgePanels state={state} right={0} cx={{ workspaceId: "w", content: undefined, selection: [] }} />;
  }
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<Shell />));
  const sash = host.querySelector<HTMLElement>('[role="separator"]')!;
  const panel = () => host.querySelector<HTMLElement>(".kx-edge-panel")!;
  expect(panel().style.width).toBe("380px");
  await act(async () => { sash.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })); });
  expect(panel().style.width).toBe("396px");
  expect(localStorage.getItem("key.panel.test-panel.width")).toBe("396");
  await act(async () => { sash.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true })); });
  expect(panel().style.width).toBe("720px");
  await act(async () => { sash.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); });
  expect(panel().style.width).toBe("380px");
  expect(localStorage.getItem("key.panel.test-panel.width")).toBeNull();
  // A drag: pointer events move the leading edge (left widens), committed on release.
  sash.setPointerCapture = () => {};
  await act(async () => {
    sash.dispatchEvent(Object.assign(new MouseEvent("pointerdown", { bubbles: true, clientX: 500, button: 0 }), { pointerId: 1 }));
    sash.dispatchEvent(Object.assign(new MouseEvent("pointermove", { bubbles: true, clientX: 400 }), { pointerId: 1 }));
    sash.dispatchEvent(Object.assign(new MouseEvent("pointerup", { bubbles: true, clientX: 400 }), { pointerId: 1 }));
  });
  expect(panel().style.width).toBe("480px");
  expect(localStorage.getItem("key.panel.test-panel.width")).toBe("480");
  expect(widths.at(-1)).toBe(480);
  act(() => root.unmount());
});
