// @vitest-environment jsdom
// M2's install sheet: the kernel's dry run lists what the chosen package asks for (each
// permission with its reason, a local service by its port); Install installs it, Cancel leaves
// nothing; a package the kernel refuses says why and cannot be installed.
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { PluginInstallSheet, installSummary, requestPluginInstall, takePluginInstallRequest } from "./PluginInstallSheet";
import type { InstallAnswer } from "../shared/scheduler";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const answer = (installed: boolean): InstallAnswer => ({
  plugin: "org.example.local-transcriber", name: "Local Transcriber", version: "0.1.0", publisher: "Example Plugins",
  description: "Transcribes with a speech engine you run on this Mac.", runtime: "jsWorker",
  permissions: [
    { permission: { kind: "localService", ports: [8178] }, reason: "Sends the recording's path to the engine on this Mac." },
    { permission: { kind: "actions", patterns: ["library.media.get"] }, reason: "Reads the video's file." },
  ],
  provides: ["media.transcriber"], consumes: [], installed,
});

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  document.body.innerHTML = "";
});

async function mount(element: React.ReactElement) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(element));
  await act(async () => { await Promise.resolve(); });
}

const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === label) as HTMLButtonElement;

it("lists what the package asks for, then installs it", async () => {
  const install = vi.fn(async (_path: string, dryRun: boolean) => answer(!dryRun));
  const onDone = vi.fn();
  await mount(<PluginInstallSheet path="/Users/me/local-transcriber" onClose={() => undefined} onDone={onDone} api={{ activity: vi.fn(), control: vi.fn(), install }} />);
  expect(install).toHaveBeenCalledWith("/Users/me/local-transcriber", true);
  const text = document.body.textContent ?? "";
  expect(text).toContain("Install “Local Transcriber”?");
  expect(text).toContain("Connects to a service on this Mac: port 8178");
  expect(text).toContain("Sends the recording's path to the engine on this Mac.");
  expect(text).toContain("Runs Key's actions: library.media.get");
  expect(text).toContain("Offers media.transcriber");
  expect(text).toContain("It is added turned off.");
  await act(async () => button("Install").click());
  await act(async () => { await Promise.resolve(); });
  expect(install).toHaveBeenLastCalledWith("/Users/me/local-transcriber", false);
  expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ installed: true }));
  expect(installSummary(answer(true))).toMatch(/^Local Transcriber was installed, turned off\./);
});

it("Cancel installs nothing", async () => {
  const install = vi.fn(async (_path: string, dryRun: boolean) => answer(!dryRun));
  const onClose = vi.fn();
  await mount(<PluginInstallSheet path="/p" onClose={onClose} onDone={() => undefined} api={{ activity: vi.fn(), control: vi.fn(), install }} />);
  await act(async () => button("Cancel").click());
  expect(onClose).toHaveBeenCalled();
  expect(install).toHaveBeenCalledTimes(1);
  expect(install).toHaveBeenCalledWith("/p", true);
});

it("says why a package is refused and offers no install", async () => {
  const install = vi.fn(async () => { throw new Error("Error invoking remote method 'key:plugin-install': Error: invalid_params: org.example.x: dist/main.js is not in the package (build it first)"); });
  await mount(<PluginInstallSheet path="/p" onClose={() => undefined} onDone={() => undefined} api={{ activity: vi.fn(), control: vi.fn(), install }} />);
  expect(document.querySelector("[role=alert]")?.textContent).toBe("org.example.x: dist/main.js is not in the package (build it first)");
  expect(button("Install").disabled).toBe(true);
});

it("the palette's request opens Settings at Plugins and is taken once", () => {
  const opened = vi.fn();
  window.addEventListener("key:open-settings-section", opened);
  requestPluginInstall();
  expect((opened.mock.calls[0][0] as CustomEvent).detail).toEqual({ window: "app", section: "plugins" });
  expect(takePluginInstallRequest()).toBe(true);
  expect(takePluginInstallRequest()).toBe(false);
  window.removeEventListener("key:open-settings-section", opened);
});
