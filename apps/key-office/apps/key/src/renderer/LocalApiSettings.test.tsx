// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import LocalApiSettings from "./LocalApiSettings";
import type { LocalApiSettingsBridge, LocalApiStatus } from "../shared/local-api";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root, host: HTMLDivElement;
afterEach(async () => { if (root) await act(async () => root.unmount()); host?.remove(); });
async function setup(initial: Partial<LocalApiStatus> = {}) {
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  let state: LocalApiStatus = { configuration: { enabled: false, port: 47616 }, listening: false, clients: [], activity: {}, ...initial };
  const api: LocalApiSettingsBridge = {
    status: vi.fn(async () => structuredClone(state)),
    configure: vi.fn(async configuration => { state = { ...state, configuration, listening: configuration.enabled }; return structuredClone(state); }),
    issue: vi.fn(async (name, grant) => { const client = { id: "client", name, grant, createdAt: "" }; state.clients.push(client); return { client, token: "key_once-only-token" }; }),
    revoke: vi.fn(async id => { state.clients = state.clients.filter(client => client.id !== id); }),
    stopSession: vi.fn(async id => { state.sessions = state.sessions?.filter(session => session.id !== id); }),
    activity: vi.fn(async () => [
      { seq: 2, at: Date.now(), caller: "cli:c1", action: "note.save", workspaceId: "w1", via: "rest" as const, outcome: "refused" as const, code: "scope_denied" },
      { seq: 1, at: Date.now(), caller: "cli:c1", action: "library.summary.get", workspaceId: "w1", via: "mcp" as const, outcome: "ok" as const },
    ]),
  };
  await act(async () => root.render(<LocalApiSettings workspaces={[{ id: "w1", name: "Research", root: "/research" }]} api={api} />));
  const input = (label: string) => host.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[aria-label="${label}"]`)!;
  const type = async (label: string, value: string) => act(async () => { const element = input(label); Object.getOwnPropertyDescriptor(element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, "value")!.set!.call(element, value); element.dispatchEvent(new Event("input", { bubbles: true })); });
  const click = async (label: string) => act(async () => { const button = [...host.querySelectorAll("button")].find(button => button.textContent === label)!; button.click(); });
  return { api, input, type, click, host };
}
describe("Local API Settings controls", () => {
  it("configures explicit opt-in and port through its guarded bridge", async () => {
    const { api, input, type, click } = await setup();
    await act(async () => input("Allow local connections").click()); await type("Local API port", "47625"); await click("Apply");
    expect(api.configure).toHaveBeenCalledWith({ enabled: true, port: 47625 }); expect(host.textContent).toContain("Listening on 127.0.0.1:47625");
  });
  it("creates a read-only workspace-limited client, shows its token once, and revokes it", async () => {
    const { api, input, type, click } = await setup();
    await click("Add Client…");
    expect(input("Destructive actions without asking").disabled).toBe(true);
    await type("Client name", "Agent"); await type("Allowed actions", "library.summary.get\nlibrary.source.*"); await click("Create token");
    expect(api.issue).toHaveBeenCalledWith("Agent", { readOnly: true, workspaceIds: ["w1"], actionNames: ["library.summary.get", "library.source.*"], preapprovedDestructive: false, os: [], openExternalUrl: false, fileRoots: [] });
    expect(input("New API token").value).toBe("key_once-only-token"); await click("Done"); expect(host.querySelector('[aria-label="New API token"]')).toBeNull();
    expect(host.textContent).toContain("Not connected"); expect(host.querySelector('[aria-label="Client name"]')).toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Revoke Agent"]')!.click()); expect(api.revoke).toHaveBeenCalledWith("client"); expect(host.textContent).toContain("No clients have access");
  });
  it("grants destructive pre-approval and OS services, and reports persistence failures without a token", async () => {
    const { api, input, type, click } = await setup();
    await click("Add Client…");
    await act(async () => { input("Read-only access").click(); }); await act(async () => { input("Destructive actions without asking").click(); input("All workspaces").click(); input("Allow Open and save dialogs").click(); input("Allow Open web links").click(); });
    await type("Client name", "Writer"); await type("Office file folders", "/documents\n/documents");
    vi.mocked(api.issue).mockRejectedValueOnce(Error("Cannot persist client")); await click("Create token");
    expect(api.issue).toHaveBeenCalledWith("Writer", { readOnly: false, workspaceIds: null, actionNames: null, preapprovedDestructive: true, os: ["dialogs"], openExternalUrl: true, fileRoots: ["/documents"] });
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Cannot persist client"); expect(host.querySelector('[aria-label="New API token"]')).toBeNull();
  });
  it("lists agent sessions read-only and stops one", async () => {
    const { api, click, host } = await setup({ sessions: [{ id: "s1", name: "Tidy the methods", workspaceId: "w1", startedAt: "2026-11-30T09:05:00Z", fileRoots: ["/research/Thesis"] }] });
    expect(host.textContent).toContain("Agent sessions (1)");
    expect(host.textContent).toMatch(/Tidy the methods.*Research · Started .* · Files in Thesis/);
    expect(host.querySelector('[aria-label="Revoke Tidy the methods"]')).toBeNull();
    await click("Stop");
    expect(api.stopSession).toHaveBeenCalledWith("s1");
    expect(host.textContent).not.toContain("Agent sessions");
  });
  it("shows a client's recent activity from the kernel, without parameters", async () => {
    const grant = { readOnly: true, workspaceIds: ["w1"], actionNames: null, preapprovedDestructive: false, os: [], openExternalUrl: false, fileRoots: [] };
    const { api, host } = await setup({ clients: [{ id: "c1", name: "key on Mac", createdAt: "", grant, kind: "cli" }] });
    expect(host.textContent).toContain("Command line");
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Recent activity of key on Mac"]')!.click());
    expect(api.activity).toHaveBeenCalledWith("c1");
    const rows = [...host.querySelectorAll('[aria-label="Recent activity"] li')].map((li) => li.textContent);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain("note.save"); expect(rows[0]).toContain("REST · Research"); expect(rows[0]).toContain("Refused, outside its grant");
    expect(rows[1]).toContain("MCP · Research"); expect(rows[1]).toContain("Done");
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Recent activity of key on Mac"]')!.click());
    expect(host.querySelector('[aria-label="Recent activity"]')).toBeNull();
  });
});
