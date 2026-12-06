// @vitest-environment jsdom
// M2: a plugin's page offers it as a seam's provider beside Key's own (a transcriber) and picks
// it through the kernel; the pick shows, and Key's own can be picked back.
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { SeamProviders, activeProvider } from "./SeamProviders";
import type { SeamInfo } from "../shared/kernel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const transcriber = (chosen?: string): SeamInfo => ({
  seam: "media.transcriber", sealed: false, cardinality: "single", consumers: [], ...(chosen ? { chosen } : {}),
  providers: [{ plugin: "com.example.local-transcriber", version: "1.0.0", priority: 0 }, { plugin: "org.key.transcribe", version: "1.0.0", priority: 0 }],
});
const names: Record<string, string> = { "org.key.transcribe": "Transcription", "com.example.local-transcriber": "Local Transcriber" };
const nameOf = (id: string) => names[id] ?? id;

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});
async function mount(element: React.ReactElement) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(element));
  await act(async () => { await Promise.resolve(); });
}
const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === label) as HTMLButtonElement | undefined;

it("picks the plugin as the transcriber, and Key's own again", async () => {
  let chosen: string | undefined;
  const bridge = {
    kernelSeams: vi.fn(async () => [transcriber(chosen), { seam: "os.mail", sealed: false, cardinality: "single" as const, providers: [{ plugin: "kernel", version: "1.0.0", priority: 0 }], consumers: [] }]),
    chooseSeamProvider: vi.fn(async (_seam: string, plugin: string) => { chosen = plugin; return [transcriber(chosen)]; }),
  };
  await mount(<SeamProviders pluginId="com.example.local-transcriber" nameOf={nameOf} bridge={bridge} />);
  expect(host!.textContent).toContain("A transcriber for video and audio");
  expect(host!.textContent).toContain("Key uses Transcription.");
  await act(async () => button("Use This Plugin")!.click());
  expect(bridge.chooseSeamProvider).toHaveBeenCalledWith("media.transcriber", "com.example.local-transcriber");
  expect(host!.textContent).toContain("Key uses Local Transcriber.");
  await act(async () => button("Use Transcription")!.click());
  expect(bridge.chooseSeamProvider).toHaveBeenLastCalledWith("media.transcriber", "org.key.transcribe");
});

it("shows nothing for a plugin that offers no seam with another provider", async () => {
  await mount(<SeamProviders pluginId="org.example.other" nameOf={nameOf} bridge={{ kernelSeams: async () => [transcriber()], chooseSeamProvider: vi.fn() }} />);
  expect(host!.textContent).toBe("");
});

it("a pick that is off is not the active one: Key's own answers", () => {
  const off = { ...transcriber("com.example.gone"), providers: transcriber().providers };
  expect(activeProvider(off)).toBe("org.key.transcribe");
  expect(activeProvider(transcriber("com.example.local-transcriber"))).toBe("com.example.local-transcriber");
});
