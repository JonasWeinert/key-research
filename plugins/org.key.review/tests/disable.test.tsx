// @vitest-environment jsdom
// Turning org.key.review off and on (docs/architecture/plugin-packages.md, "Disabling"), in the
// renderer and main: every review surface goes at once (the review tab, the sidebar's Reviews
// row, the new-review and send-to-review sheets on the hosts point, the palette rows, "Send to
// review…" in the selection menus and the seams: a source page's reviews and database search's
// "Send to review…"), what is left keeps working (a source page draws its full texts without
// asking reviews anything; database search keeps its own seam), main's half stops, and turning
// it on brings all of it back without a reload. The kernel's and the host's halves are tested in
// crates/key-review/tests/lifecycle.rs.
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { isPluginEnabled, kernelPlugins, resetPluginsForTest } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { views } from "../../../apps/key-office/apps/key/src/renderer/contributions/views";
import { sidebar } from "../../../apps/key-office/apps/key/src/renderer/contributions/sidebar";
import { hosts } from "../../../apps/key-office/apps/key/src/renderer/contributions/hosts";
import { menus } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import { seam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { ReviewSend, ReviewSource } from "../ui/api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeAll(async () => {
  // As the shell does: every plugin's renderer half, the packages' with them.
  await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
});
afterEach(resetPluginsForTest);

const REVIEW = "org.key.review";
const owned = (point: { all(): readonly { owner: string; data: object }[] }, key: (d: never) => string) => point.all().filter((c) => c.owner === REVIEW).map((c) => key(c.data as never)).sort();
const surfaces = () => ({
  views: owned(views, (d: { id: string }) => d.id),
  sidebar: owned(sidebar, (d: { id: string }) => d.id),
  hosts: owned(hosts, (d: { id: string }) => d.id),
  menus: owned(menus, (d: { menu: string; action: string }) => `${d.menu} ${d.action}`),
  source: !!seam<ReviewSource>("org.key.review.source"),
  send: !!seam<ReviewSend>("org.key.review.send"),
});
const ON = {
  views: ["review"],
  sidebar: ["reviews"],
  hosts: ["review-sheets"],
  menus: ["palette review-new", "palette review-open", "selection/context review.send"],
  source: true,
  send: true,
};

it("loads from the package through the shell's plugin index", async () => {
  const { pluginModules } = await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
  expect(Object.keys(pluginModules).some((file) => file.endsWith("plugins/org.key.review/ui/index.tsx"))).toBe(true);
  expect(surfaces()).toEqual(ON);
});

it("hides every review surface while it is off and brings them back", async () => {
  await kernelPlugins.setEnabled({ pluginId: REVIEW, enabled: false });
  expect(isPluginEnabled(REVIEW)).toBe(false);
  expect(surfaces()).toEqual({ views: [], sidebar: [], hosts: [], menus: [], source: false, send: false });
  // Other plugins' seams the review draws from are untouched.
  expect(seam("org.key.literature.search")).toBeDefined();
  expect(seam("org.key.web.browserBar")).toBeDefined();
  expect(seam("org.key.pdf.reading")).toBeDefined();
  await kernelPlugins.setEnabled({ pluginId: REVIEW, enabled: true });
  expect(surfaces()).toEqual(ON);
});

it("leaves a source page without its reviews part, asking reviews nothing, while it is off", async () => {
  const { ReviewLinks } = await import("../../../apps/key-office/apps/key/src/renderer/source-full-texts");
  const asked: string[] = [];
  const action = vi.fn(async (name: string) => {
    asked.push(name);
    if (name === "library.review.linksForSource") return [{ reviewId: "r1", reviewName: "Sleep and memory", recordId: "rec1", state: "included", differ: 0 }];
    return [];
  });
  (globalThis as { window: { key?: object } }).window.key = { action, on: () => () => {} };
  const draw = async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<ReviewLinks invoke={(async () => null) as never} workspaceId="w1" sourceId="s1" />));
    const text = host.textContent ?? "";
    await act(async () => root.unmount());
    host.remove();
    return text;
  };
  await kernelPlugins.setEnabled({ pluginId: REVIEW, enabled: false });
  expect(await draw()).toBe("");
  expect(asked).toEqual([]);

  await kernelPlugins.setEnabled({ pluginId: REVIEW, enabled: true });
  expect(await draw()).toContain("In review Sleep and memory");
  expect(asked).toContain("library.review.linksForSource");
});

it("stops main's half with the plugin and starts it again", async () => {
  const { MainPlugins } = await import("../../../apps/key-office/apps/key/src/main/app-plugins");
  const { default: review } = await import("../main/plugin");
  expect(review.id).toBe(REVIEW);
  // Whatever the kernel lends: each method records nothing and gives back a way to undo it.
  const context = new Proxy({}, { get: (_, name) => (name === "then" ? undefined : vi.fn(() => () => {})) });
  const plugins = new MainPlugins([review]);
  await plugins.activate(() => context as never);
  expect(plugins.running).toBe(true);
  await plugins.stateChanged({ id: REVIEW, state: "disabled" });
  expect(plugins.running).toBe(false);
  await plugins.stateChanged({ id: REVIEW, state: "enabled" });
  expect(plugins.running).toBe(true);
  await plugins.stop();
});
