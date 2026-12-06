// @vitest-environment jsdom
// org.key.transcribe in the renderer: its seam runs the typed actions, Media's empty transcript
// offers Transcribe through it (a wait from the motion set while it runs, Stop to cancel), and
// switching Transcription off takes the seam away so Media offers only the import.
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { kernelPlugins, resetPluginsForTest } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { seam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { MediaTranscript } from "../../org.key.media/ui/MediaTranscript";
import { TRANSCRIBER_SEAM, type Transcriber } from "../ui/api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const calls: [string, unknown][] = [];
(globalThis as { key?: object }).key = {
  on: () => () => {},
  actionWindowId: () => 1,
  action: vi.fn(async (name: string, params: unknown) => {
    calls.push([name, params]);
    // As the preload answers: the action's result, its envelope unwrapped.
    return name === "media.transcribe" ? { source: "v1", cues: 3, language: "en", model: "parakeet-tdt-0.6b-v3-q8" } : { cancelled: true };
  }),
};
beforeAll(async () => {
  await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
});
afterEach(resetPluginsForTest);

it("runs the typed actions and goes while Transcription is off", async () => {
  const t = seam<Transcriber>(TRANSCRIBER_SEAM)!;
  expect(await t.transcribe("w1", "v1", "de")).toMatchObject({ cues: 3 });
  await t.cancel("w1", "v1");
  expect(calls.map(([name]) => name)).toEqual(["media.transcribe", "media.transcribe.cancel"]);
  expect(calls[0][1]).toEqual({ workspaceId: "w1", source: "v1", language: "de" });
  await kernelPlugins.setEnabled({ pluginId: "org.key.transcribe", enabled: false });
  expect(seam(TRANSCRIBER_SEAM)).toBeUndefined();
  await kernelPlugins.setEnabled({ pluginId: "org.key.transcribe", enabled: true });
  expect(seam(TRANSCRIBER_SEAM)).toBeDefined();
});

it("offers Transcribe in an empty transcript, waits with Stop, and comes back", async () => {
  let finish!: () => void;
  const run = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
  const cancel = vi.fn();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<MediaTranscript cues={[]} time={0} onSeek={() => {}} onImport={() => {}} transcribe={{ run, cancel }} />));
  const button = [...host.querySelectorAll("button")].find((b) => b.textContent === "Transcribe")!;
  expect(host.textContent).toContain("Transcribe the speech on this Mac");
  await act(async () => button.click());
  expect(run).toHaveBeenCalledTimes(1);
  expect(host.querySelector("[role=status]")?.textContent).toContain("Transcribing on this Mac");
  expect(host.querySelector(".kx-waiting")).not.toBeNull();
  await act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Stop")!.click());
  expect(cancel).toHaveBeenCalledTimes(1);
  await act(async () => finish());
  expect([...host.querySelectorAll("button")].some((b) => b.textContent === "Transcribe")).toBe(true);
  await act(async () => root.render(<MediaTranscript cues={[]} time={0} onSeek={() => {}} onImport={() => {}} />));
  expect([...host.querySelectorAll("button")].some((b) => b.textContent === "Transcribe")).toBe(false);
  root.unmount();
});

it("says an online video without captions cannot be transcribed", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<MediaTranscript cues={[]} time={0} onSeek={() => {}} onImport={() => {}} cannotTranscribe="This online video has no captions Key can use, and Key transcribes only files on this Mac." />));
  expect(host.textContent).toContain("no captions Key can use");
  expect(host.textContent).toContain("Import a WebVTT or SRT file");
  expect([...host.querySelectorAll("button")].some((b) => b.textContent === "Transcribe")).toBe(false);
  root.unmount();
});
