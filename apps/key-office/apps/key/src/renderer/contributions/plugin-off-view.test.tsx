// @vitest-environment jsdom
// A tab of a turned-off plugin (docs/program/parity-audit.md (b) 3): it keeps its place and
// draws "<Plugin> is turned off" with "Turn on <Plugin>", which turns the plugin on through the
// kernel's typed action and brings the tab's own content back. Tested with canvas and the
// systematic review (and the literature databases', the workspace's search and the documents' tabs).
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { isPluginEnabled, kernelPlugins, resetPluginsForTest } from "./lifecycle";
import { ContributedView, offViewFor, views, type ViewContext } from "./views";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as { key?: object }).key = { on: () => () => {} };
vi.mock("electron", () => ({ app: { on: vi.fn(), off: vi.fn() } }));
beforeAll(async () => {
  // As the shell does: every plugin's renderer half, the packages' with them.
  await import("../plugin-index");
}, 120_000);

let root: Root, container: HTMLDivElement;
beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  resetPluginsForTest();
});

// No workspace: an enabled view that needs one draws nothing, so the test sees only the placeholder.
const cx = (spec: Record<string, unknown>): Omit<ViewContext, "workspaceId"> => ({
  invoke: (async () => null) as never, viewId: "v1", spec, visible: true, active: true, suspended: false, workspaces: [], refreshKey: 0, task: () => {}, onSave: () => {},
});

for (const [pluginId, name, section, spec] of [
  ["org.key.canvas", "Canvas", "canvas", { section: "canvas", canvasId: "c1" }],
  ["org.key.review", "Systematic review", "review", { section: "review", reviewId: "r1" }],
  ["org.key.literature", "Literature databases", "databases", { section: "databases" }],
  ["org.key.search", "Search", "search", { section: "search" }],
  ["org.key.office", "Office", "document", { section: "document", path: "/w/Thesis.docx" }],
] as const) {
  it(`draws a ${section} tab as turned off while ${pluginId} is off, and its content again once turned on`, async () => {
    expect(views.all().some((v) => v.owner === pluginId)).toBe(true);
    await act(async () => root.render(<ContributedView section={section} cx={cx(spec)} />));
    expect(container.querySelector("[data-plugin-off]")).toBeNull();

    await act(async () => void (await kernelPlugins.setEnabled({ pluginId, enabled: false })));
    expect(offViewFor(section, spec)?.owner).toBe(pluginId);
    const placeholder = container.querySelector(`[data-plugin-off="${pluginId}"]`);
    expect(placeholder?.querySelector("h2")?.textContent).toBe(`${name} is turned off`);
    const button = [...container.querySelectorAll("button")].find((b) => b.textContent === `Turn on ${name}`);
    expect(button).toBeDefined();

    await act(async () => button!.click());
    await vi.waitFor(() => expect(isPluginEnabled(pluginId)).toBe(true));
    await act(async () => {});
    expect(container.querySelector("[data-plugin-off]")).toBeNull();
    expect(offViewFor(section, spec)).toBeUndefined();
  });
}

it("draws nothing for a section no plugin draws, on or off", async () => {
  await act(async () => root.render(<ContributedView section="no-such-section" cx={cx({})} />));
  expect(container.innerHTML).toBe("");
});
