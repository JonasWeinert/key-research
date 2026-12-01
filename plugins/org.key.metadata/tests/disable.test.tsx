// @vitest-environment jsdom
// Turning org.key.metadata off and on (docs/architecture/plugin-packages.md, "Disabling"), in the
// renderer and main: its seam leaves at once, so a retraction notice keeps showing what was found
// but offers no Dismiss, "Update metadata…" answers that Metadata is turned off and asks nothing,
// and its Help topic's explanation stays registered; main's half tells running hosts the lookups'
// options when it starts. Turning it on brings all of it back without a reload. The kernel's and
// the host's halves are tested in crates/key-metadata/tests/lifecycle.rs.
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { isPluginEnabled, kernelPlugins, resetPluginsForTest } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { seam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { RetractionNotice } from "../../../apps/key-office/apps/key/src/renderer/source-notices";
import MetadataUpdateSheet from "../../../apps/key-office/apps/key/src/renderer/MetadataUpdateSheet";
import { GlobalDrawerHost } from "../../../apps/key-office/apps/key/src/renderer/GlobalDrawer";
import type { MetadataLookups } from "../ui/api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const asked: string[] = [];
(globalThis as { key?: object }).key = {
  on: () => () => {},
  actionWindowId: () => 1,
  // The sheet's overlay (GlobalDrawerHost) as the shell grants it, with no native frames.
  tabAction: async (action: string) => (action === "global-overlay-open" ? { frames: [] } : null),
  action: vi.fn(async (name: string) => {
    if (name.startsWith("ui.")) return name === "ui.overlay.open" ? { frames: [] } : null;
    asked.push(name);
    if (name === "metadata.preview") return [{ id: "a", title: "A paper", via: "openalex", changes: [{ field: "year", label: "Year", old: 2023, new: 2024, edited: false, selected: true }] }];
    return null;
  }),
};
vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
beforeAll(async () => {
  await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
});
afterEach(resetPluginsForTest);

const METADATA = "org.key.metadata";
const lookups = () => seam<MetadataLookups>("org.key.metadata.lookups");

it("loads from the package through the shell's plugin index", async () => {
  const { pluginModules } = await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
  expect(Object.keys(pluginModules).some((file) => file.endsWith("plugins/org.key.metadata/ui/index.tsx"))).toBe(true);
  expect(typeof lookups()?.action).toBe("function");
});

it("keeps what lookups found while it is off, hides what asks, and restores it", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const source = { id: "a", title: "A paper", retracted: 1, retractionKind: "retraction", retractionNotice: "10.1/notice", retractionDate: "2026-09-14" } as never;
  const draw = () =>
    act(async () =>
      root.render(
        <>
          <RetractionNotice invoke={(async () => null) as never} workspaceId="w1" source={source} onChanged={() => {}} />
          <MetadataUpdateSheet invoke={(async () => null) as never} workspaceId="w1" ids={["a"]} onClose={() => {}} onDone={() => {}} />
          <GlobalDrawerHost />
        </>,
      ),
    );
  await draw();
  await vi.waitFor(() => expect(document.body.textContent).toContain("Apply"));
  expect(host.querySelector(".kx-retracted")?.textContent).toContain("Retraction notice (2026-09-14)");
  expect([...host.querySelectorAll(".kx-retracted button")].map((b) => b.textContent)).toContain("Dismiss");
  expect(asked).toContain("metadata.preview");
  expect(document.body.textContent).toContain("Apply");

  asked.length = 0;
  await kernelPlugins.setEnabled({ pluginId: METADATA, enabled: false });
  expect(isPluginEnabled(METADATA)).toBe(false);
  expect(lookups()).toBeUndefined();
  await draw();
  await act(async () => {});
  // What was found stays: the notice and its link, without Dismiss.
  expect(host.querySelector(".kx-retracted")?.textContent).toContain("Retraction notice (2026-09-14)");
  expect([...host.querySelectorAll(".kx-retracted button")].map((b) => b.textContent)).not.toContain("Dismiss");
  // Update metadata asks nothing and says why.
  expect(asked).toEqual([]);
  await vi.waitFor(() => expect(document.body.textContent).toContain("Metadata is turned off in Settings › Plugins"));
  // The library's seams are untouched.
  expect(seam("org.key.library.items")).toBeDefined();

  await kernelPlugins.setEnabled({ pluginId: METADATA, enabled: true });
  expect(typeof lookups()?.action).toBe("function");
  await draw();
  await act(async () => {});
  expect([...host.querySelectorAll(".kx-retracted button")].map((b) => b.textContent)).toContain("Dismiss");
  expect(asked).toContain("metadata.preview");
  await act(async () => root.unmount());
  host.remove();
});

it("tells running hosts the lookups' options when its main half starts", async () => {
  vi.doMock("../../../apps/key-office/apps/key/src/main/services/setup", () => ({
    enrichOptionsRequest: () => ({ command: "store_enrich_options", args: { auto: true, mailto: "me@example.org", apiKey: "", keyMode: "fallback" } }),
  }));
  const { default: plugin } = await import("../main/plugin");
  const broadcast = vi.fn(async () => {});
  const running = await plugin.activate({ broadcast } as never);
  expect(broadcast).toHaveBeenCalledWith("store_enrich_options", { auto: true, mailto: "me@example.org", apiKey: "", keyMode: "fallback" });
  await running?.stop();
  vi.doUnmock("../../../apps/key-office/apps/key/src/main/services/setup");
});
