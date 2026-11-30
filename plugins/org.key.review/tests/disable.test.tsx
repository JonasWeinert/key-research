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
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  expect(review.id).toBe(REVIEW);
  const file = join(mkdtempSync(join(tmpdir(), "key-review-disable-")), "walk.pdf");
  writeFileSync(file, "%PDF-1.7 walking");
  // The host's steps as main lends them (the kernel adds the rest, the AI seam among them).
  const invoke = vi.fn(async (_workspace: string, command: string) =>
    command === "review_fulltext_info" ? { path: file } : command === "review_ai_request" ? { messages: [] } : { value: "include", score: 0.9, rationale: "Walking trial", model: "m" });
  const ai = { ask: vi.fn(async () => ({ content: "{}", model: "m" })), status: () => ({ provider: "p", providerName: "P", model: "m", available: true }) };
  const plugins = new MainPlugins([review]);
  plugins.provideHost("org.key.ai.completion", ai);
  await plugins.activate(() => ({ invoke }) as never);
  expect(plugins.running).toBe(true);
  const bytes = { workspaceId: "w1", reviewId: "r1", recordId: "rec" };
  expect(new TextDecoder().decode(await plugins.runAction("library.review.fulltextBytes", bytes) as Uint8Array)).toBe("%PDF-1.7 walking");
  expect(await plugins.runAction("library.review.aiSuggest", { ...bytes, stage: "ta" })).toMatchObject({ value: "include" });
  expect(invoke).toHaveBeenCalledWith("w1", "review_ai_answer", expect.objectContaining({ reviewId: "r1", content: "{}", call: expect.objectContaining({ provider: "p", modelReported: "m" }) }));
  await expect(plugins.runAction("library.review.aiSuggest", { ...bytes, stage: "ta", extra: 1 })).rejects.toThrow("params.extra is not a parameter");
  await plugins.stateChanged({ id: REVIEW, state: "disabled" });
  expect(plugins.running).toBe(false);
  await expect(plugins.runAction("library.review.fulltextBytes", bytes)).rejects.toThrow("Its plugin is not running");
  await plugins.stateChanged({ id: REVIEW, state: "enabled" });
  expect(plugins.running).toBe(true);
  expect((await plugins.runAction("library.review.fulltextBytes", bytes) as Uint8Array).length).toBe(16);
  await plugins.stop();
});
