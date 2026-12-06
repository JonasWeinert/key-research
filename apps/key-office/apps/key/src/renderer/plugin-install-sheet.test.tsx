// @vitest-environment jsdom
// M2's install sheet: the kernel's dry run lists what the chosen package asks for (each
// permission with its reason, a local service by its port); Install installs it, Cancel leaves
// nothing; a package the kernel refuses says why and cannot be installed. The sheet says first
// that the package is unsigned, then what it may do; every permission kind reads in plain words.
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { PluginInstallSheet, installSummary, requestPluginInstall, takePluginInstallRequest } from "./PluginInstallSheet";
import { permissionLabel } from "./plugin-permissions";
import type { InstallAnswer } from "../shared/scheduler";
import type { Permission } from "@key/plugin-api";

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
  expect(text).toContain("Offers itself as a transcriber for video and audio");
  // Unsigned, said before the list of what it may do.
  const note = document.querySelector(".kx-install-unsigned")?.textContent ?? "";
  expect(note).toContain("Key can't confirm who made this plugin: it isn't signed.");
  expect(note).toContain("“Example Plugins” is the name its package gives.");
  expect(text.indexOf("it isn't signed")).toBeLessThan(text.indexOf("If you install it and turn it on, it may"));
  expect(text.indexOf("If you install it and turn it on, it may")).toBeLessThan(text.indexOf("Connects to a service on this Mac"));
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

it("describes every permission kind in plain words", () => {
  // Typed by kind: a new kind in @key/plugin-api fails to compile here until it is described.
  const every: { [K in Permission["kind"]]: Extract<Permission, { kind: K }> } = {
    actions: { kind: "actions", patterns: ["library.media.get"] },
    itemsRead: { kind: "itemsRead", kinds: ["source"] },
    itemsWrite: { kind: "itemsWrite" },
    filesRead: { kind: "filesRead", mediaTypes: ["application/pdf"] },
    filesWrite: { kind: "filesWrite" },
    annotationsRead: { kind: "annotationsRead" },
    annotationsWrite: { kind: "annotationsWrite" },
    pluginData: { kind: "pluginData", plugin: "org.example.other", write: true },
    network: { kind: "network", hosts: ["api.crossref.org"] },
    localService: { kind: "localService", ports: [8178] },
    clipboardRead: { kind: "clipboardRead" },
    clipboardWrite: { kind: "clipboardWrite" },
    openExternalUrl: { kind: "openExternalUrl" },
    os: { kind: "os", services: ["dialogs"] },
    secrets: { kind: "secrets" },
    ai: { kind: "ai" },
    intercept: { kind: "intercept", hooks: ["action.run"] },
    provide: { kind: "provide", seams: ["media.transcriber"] },
    resident: { kind: "resident" },
    background: { kind: "background" },
    browserPage: { kind: "browserPage", capabilities: ["readSelection"], sites: ["https://docs.example.org/*"] },
  };
  const labels = Object.values(every).map((p) => permissionLabel(p as Permission, (id) => (id === "org.example.other" ? "Other" : id)));
  for (const label of labels) {
    expect(label).toMatch(/^[A-Z]/);
    expect(label).not.toMatch(/^Asks for /);
  }
  expect(new Set(labels).size).toBe(labels.length);
  expect(permissionLabel({ kind: "localService", ports: [8178, 8179] })).toBe("Connects to a service on this Mac: port 8178, 8179");
  expect(permissionLabel({ kind: "intercept", hooks: ["action.run"] })).toBe("Sees and can change or stop every action before it runs");
  expect(permissionLabel({ kind: "pluginData", plugin: "org.example.other", write: true }, () => "Other")).toBe("Changes Other's data");
});
