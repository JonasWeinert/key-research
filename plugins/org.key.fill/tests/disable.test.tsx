// @vitest-environment jsdom
// Turning org.key.fill off and on (docs/architecture/plugin-packages.md, "Disabling"), in the
// renderer: its status item and its seam (the fill sheet and the filled cells' marks) go at once,
// what is left keeps working (a source's details still list its properties, with no marks and no
// fill calls), and turning it on brings all of it back
// without a reload. The kernel's and the host's halves are tested in
// crates/key-fill/tests/lifecycle.rs.
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, it } from "vitest";
import { isPluginEnabled, kernelPlugins, resetPluginsForTest } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { statusItems } from "../../../apps/key-office/apps/key/src/renderer/contributions/status";
import { seam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { FillUi } from "../ui/api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
// The preload bridge: library changes, and typed actions (recorded).
const asked: string[] = [];
const answers: Record<string, unknown> = {
  "fill.marks": { cells: { s1: { Design: { stale: true, edited: false } } }, recipes: [] },
  "fill.sourceCells": { Design: { stale: true, edited: false } },
  "fill.recipe.list": [],
  "fill.recipe.starters": [],
};
(globalThis as { key?: object }).key = { on: () => () => {}, action: async (name: string) => (asked.push(name), answers[name] ?? null) };
beforeAll(async () => {
  // As the shell does: every plugin's renderer half, the packages' with them.
  await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
});
afterEach(resetPluginsForTest);

const FILL = "org.key.fill";
const surfaces = () => ({
  status: statusItems.all().filter((c) => c.owner === FILL).map((c) => c.data.id),
  ui: !!seam<FillUi>("org.key.fill.ui"),
});

it("loads from the package through the shell's plugin index", async () => {
  const { pluginModules } = await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
  expect(Object.keys(pluginModules).some((file) => file.endsWith("plugins/org.key.fill/ui/index.tsx"))).toBe(true);
  expect(surfaces()).toEqual({ status: ["fill"], ui: true });
});

it("hides every fill surface while it is off and brings them back", async () => {
  await kernelPlugins.setEnabled({ pluginId: FILL, enabled: false });
  expect(isPluginEnabled(FILL)).toBe(false);
  expect(surfaces()).toEqual({ status: [], ui: false });
  // Other plugins' seams are untouched.
  expect(seam("org.key.databases.formula")).toBeDefined();
  await kernelPlugins.setEnabled({ pluginId: FILL, enabled: true });
  expect(surfaces()).toEqual({ status: ["fill"], ui: true });
});

it("leaves a source's properties working without fill: no marks, no fill calls", async () => {
  const { TypedProperties } = await import("../../../apps/key-office/apps/key/src/renderer/SourceInspector");
  const invoke = (async (command: string) => (asked.push(command), null)) as never;
  const draw = async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const fill = seam<FillUi>("org.key.fill.ui");
    const Cells = fill?.CellsProvider ?? (({ children }: { children: React.ReactNode }) => <>{children}</>);
    await act(async () =>
      root.render(
        <Cells invoke={invoke} workspaceId="w1">
          <TypedProperties source={{ id: "s1", properties: { Design: "Trial" } }} definitions={[{ name: "Design", type: "text" }]} onCommit={() => {}} onEdit={() => {}} />
        </Cells>,
      ),
    );
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    const out = { value: (host.querySelector("input") as HTMLInputElement | null)?.value, marked: !!host.querySelector(".kx-fill-mark") };
    await act(async () => root.unmount());
    host.remove();
    return out;
  };
  await kernelPlugins.setEnabled({ pluginId: FILL, enabled: false });
  asked.length = 0;
  expect(await draw()).toEqual({ value: "Trial", marked: false });
  expect(asked.filter((c) => c.startsWith("fill.") || c.startsWith("store_fill_"))).toEqual([]);

  await kernelPlugins.setEnabled({ pluginId: FILL, enabled: true });
  asked.length = 0;
  expect(await draw()).toEqual({ value: "Trial", marked: true });
  expect(asked).toContain("fill.sourceCells");
});
