// @vitest-environment jsdom
// The status bar's frame: its own bar standalone; in the host's places (HostIntegration.statusBar)
// with no bar of its own; cells the host can rank and hide; items registered for every editor.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { EditorContext, type EditorController } from "../state/editor";
import type { HostIntegration } from "../host/integration";
import { registerStatusItem, StatusBarFrame, StatusItem } from "./status";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: ReturnType<typeof createRoot> | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  localStorage.clear();
});

function Bar({ host }: { host: HostIntegration }) {
  return (
    <EditorContext.Provider value={{ host } as unknown as EditorController}>
      <StatusBarFrame
        items={[["page", "Page Number", 85], ["words", "Word Count"], ["zoom", "Zoom", 80]]}
        storage="test"
        start={(cell) => (
          <>
            {cell("page", <StatusItem label="Page 1 of 2" />)}
            {cell("words", <StatusItem label="12 words" />)}
          </>
        )}
        end={(cell) => cell("zoom", <StatusItem label="100%" />)}
      />
    </EditorContext.Provider>
  );
}
function show(host: HostIntegration) {
  const el = document.body.appendChild(document.createElement("div"));
  el.className = "editor";
  root = createRoot(el);
  act(() => root!.render(<Bar host={host} />));
  return el;
}
const cells = (el: ParentNode) => [...el.querySelectorAll<HTMLElement>("[data-status-item]")].map((n) => `${n.dataset.statusItem}@${n.dataset.priority}`);

describe("the status bar frame", () => {
  it("draws its own bar without the host's", () => {
    const el = show({});
    expect(el.querySelector(".kr-status")).not.toBeNull();
    expect(cells(el)).toEqual(["office:page@85", "office:words@50", "office:zoom@80"]);
  });
  it("puts its sides in the host's places and draws no bar", () => {
    const start = document.createElement("div");
    const end = document.createElement("div");
    const el = show({ statusBar: { start, end } });
    expect(el.querySelector(".kr-status")).toBeNull();
    expect(el.textContent).toBe("");
    expect(cells(start)).toEqual(["office:page@85", "office:words@50"]);
    expect(cells(end)).toEqual(["office:zoom@80"]);
    expect(start.firstElementChild?.getAttribute("role")).toBe("group");
    expect(start.textContent).toBe("Page 1 of 212 words");
  });
  it("shows items registered for every editor, on their side", () => {
    const start = document.createElement("div");
    const end = document.createElement("div");
    const off = registerStatusItem({ key: "cites", label: "Citations", side: "end", priority: 70, render: () => <StatusItem label="3 citations" /> });
    const other = registerStatusItem({ key: "slides", label: "Slides", side: "start", kinds: ["key-pptx"], render: () => <StatusItem label="no" /> });
    show({ statusBar: { start, end } });
    expect(cells(end)).toEqual(["office:cites@70", "office:zoom@80"]);
    expect(start.textContent).not.toContain("no");
    act(() => off());
    expect(cells(end)).toEqual(["office:zoom@80"]);
    other();
  });
});
