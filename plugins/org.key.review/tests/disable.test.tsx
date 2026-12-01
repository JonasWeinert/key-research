// @vitest-environment jsdom
// Turning org.key.review off and on (docs/architecture/plugin-packages.md, "Disabling"), in the
// renderer and main. Review v2's renderer half is the review tab, the sidebar's Reviews row, its
// sheets and palette rows, and the seams (`org.key.review.v2`, `.source`, `.send`): they go while
// the plugin is off, what other plugins draw from the review draws nothing and asks nothing, and
// turning it on brings them back without a reload. Main's half stops and starts with it. The kernel's and the
// host's halves are tested in crates/key-review/tests/lifecycle.rs.
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { isPluginEnabled, kernelPlugins, resetPluginsForTest } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { views } from "../../../apps/key-office/apps/key/src/renderer/contributions/views";
import { sidebar } from "../../../apps/key-office/apps/key/src/renderer/contributions/sidebar";
import { hosts } from "../../../apps/key-office/apps/key/src/renderer/contributions/hosts";
import { menus } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import { seam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { ReviewV2Seam } from "../ui/api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeAll(async () => {
  await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
});
afterEach(resetPluginsForTest);

const REVIEW = "org.key.review";
const owned = (point: { all(): readonly { owner: string; data: object }[] }) => point.all().filter((c) => c.owner === REVIEW).length;
const surfaces = () => ({
  contributions: owned(views) + owned(sidebar) + owned(hosts) + owned(menus),
  v2: !!seam<ReviewV2Seam>("org.key.review.v2"),
  linked: !!seam("org.key.review.source") && !!seam("org.key.review.send"),
});
// The tab, the sidebar row, the sheets' host, two palette rows and "Send to review…".
const ON = { contributions: 6, v2: true, linked: true };

it("loads from the package with its tab, sidebar row, sheets, palette rows and seams", async () => {
  const { pluginModules } = await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
  expect(Object.keys(pluginModules).some((file) => file.endsWith("plugins/org.key.review/ui/index.tsx"))).toBe(true);
  expect(surfaces()).toEqual(ON);
  expect(typeof seam<ReviewV2Seam>("org.key.review.v2")!.client("w1").prisma).toBe("function");
});

it("hides the review's seam while it is off and brings it back", async () => {
  await kernelPlugins.setEnabled({ pluginId: REVIEW, enabled: false });
  expect(isPluginEnabled(REVIEW)).toBe(false);
  expect(surfaces()).toEqual({ contributions: 0, v2: false, linked: false });
  expect(seam("org.key.literature.search")).toBeDefined();
  await kernelPlugins.setEnabled({ pluginId: REVIEW, enabled: true });
  expect(surfaces()).toEqual(ON);
});

it("leaves a source page without a reviews part, asking reviews nothing, while the review is off", async () => {
  await kernelPlugins.setEnabled({ pluginId: REVIEW, enabled: false });
  const { ReviewLinks } = await import("../../../apps/key-office/apps/key/src/renderer/source-full-texts");
  const asked: string[] = [];
  (globalThis as { window: { key?: object } }).window.key = { action: vi.fn(async (name: string) => { asked.push(name); return []; }), on: () => () => {} };
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<ReviewLinks invoke={(async () => null) as never} workspaceId="w1" sourceId="s1" />));
  expect(host.textContent ?? "").toBe("");
  expect(asked).toEqual([]);
  await act(async () => root.unmount());
  host.remove();
});

it("stops main's half with the plugin and starts it again", async () => {
  const { MainPlugins } = await import("../../../apps/key-office/apps/key/src/main/app-plugins");
  const { default: review } = await import("../main/plugin");
  expect(review.id).toBe(REVIEW);
  const plugins = new MainPlugins([review]);
  await plugins.activate(() => ({ invoke: vi.fn() }) as never);
  expect(plugins.running).toBe(true);
  await plugins.stateChanged({ id: REVIEW, state: "disabled" });
  expect(plugins.running).toBe(false);
  await plugins.stateChanged({ id: REVIEW, state: "enabled" });
  expect(plugins.running).toBe(true);
  await plugins.stop();
});
