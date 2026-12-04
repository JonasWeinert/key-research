// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import LocalApiSettings from "../ui/LocalApiSettings";
import type { LocalApiSettingsBridge, LocalApiStatus } from "../ui/api";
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
    update: vi.fn(async (id, grant) => { const client = state.clients.find(c => c.id === id)!; client.grant = grant; return structuredClone(client); }),
    catalogue: vi.fn(async () => [{ name: "library.summary.get", title: "Library summary" }, { name: "note.save", title: "Save a note" }]),
    stopSession: vi.fn(async id => { state.sessions = state.sessions?.filter(session => session.id !== id); }),
    activity: vi.fn(async () => [
      { seq: 2, at: Date.now(), caller: "cli:c1", action: "note.save", workspaceId: "w1", via: "rest" as const, outcome: "refused" as const, code: "scope_denied" },
      { seq: 1, at: Date.now(), caller: "cli:c1", action: "library.summary.get", workspaceId: "w1", via: "mcp" as const, outcome: "ok" as const },
    ]),
  };
  await act(async () => root.render(<LocalApiSettings workspaces={[{ id: "w1", name: "Research", root: "/research" }, { id: "w2", name: "Teaching", root: "/teaching" }]} api={api} dataPlugins={[{ id: "org.key.feeds", name: "Feeds" }, { id: "org.example.tags", name: "Tags" }]} />));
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
  it("changes an existing client's access in a sheet: workspaces, any action, plugin data and folders", async () => {
    const grant = { readOnly: true, workspaceIds: ["w1"], actionNames: ["library.*"], preapprovedDestructive: false, os: [], openExternalUrl: false, fileRoots: [] };
    const { api, input, type, click, host } = await setup({ clients: [{ id: "c1", name: "Agent", createdAt: "", grant }] });
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Edit access of Agent"]')!.click());
    const sheet = host.querySelector('[role="dialog"][aria-label="Access for Agent"]')!;
    expect(sheet.querySelector("h2")?.textContent).toBe("Access for “Agent”");
    // The page gives way to the sheet: one sheet at a time.
    expect(host.textContent).not.toContain("Allow local connections");
    expect(input("Allowed actions").value).toBe("library.*");
    expect((input("Allow workspace Research") as HTMLInputElement).checked).toBe(true);
    expect((input("Allow workspace Teaching") as HTMLInputElement).checked).toBe(false);
    expect(api.catalogue).toHaveBeenCalled();
    // Any action, picked from the catalogue.
    await act(async () => { const select = input("Add an action") as unknown as HTMLSelectElement; select.value = "note.save"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    // A plugin's data namespace, and the switches.
    await act(async () => { input("Allow data of Feeds").click(); });
    await act(async () => { input("Read-only access").click(); });
    await act(async () => { input("Allow workspace Teaching").click(); input("Allow Notifications").click(); });
    await type("Office file folders", "/research/Thesis");
    await click("Save");
    expect(api.update).toHaveBeenCalledWith("c1", { readOnly: false, workspaceIds: ["w1", "w2"], actionNames: ["library.*", "note.save", "plugin.data.org.key.feeds.*"], preapprovedDestructive: false, os: ["notifications"], openExternalUrl: false, fileRoots: ["/research/Thesis"] });
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(host.textContent).toContain("Reads and writes · Research, Teaching · 3 action rules");
  });
  it("grants every plugin's data, and Cancel leaves the client as it was", async () => {
    const grant = { readOnly: true, workspaceIds: null, actionNames: ["plugin.data.org.example.tags.*"], preapprovedDestructive: false, os: [], openExternalUrl: false, fileRoots: [] };
    const { api, input, click, host } = await setup({ clients: [{ id: "c1", name: "Agent", createdAt: "", grant }] });
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Edit access of Agent"]')!.click());
    expect((input("Allow data of Tags") as HTMLInputElement).checked).toBe(true);
    expect((input("Allow data of Feeds") as HTMLInputElement).checked).toBe(false);
    await act(async () => { input("Allow all plugin data").click(); });
    expect((input("Allow data of Feeds") as HTMLInputElement).checked).toBe(true);
    expect(input("Allow data of Feeds").disabled).toBe(true);
    expect(input("Allowed actions").value).toBe("plugin.data.org.example.tags.*\nplugin.data.*");
    await click("Cancel");
    expect(api.update).not.toHaveBeenCalled();
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    // With no action rules every plugin's data is included already.
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Edit access of Agent"]')!.click());
    await act(async () => { const t = input("Allowed actions") as HTMLTextAreaElement; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(t, ""); t.dispatchEvent(new Event("input", { bubbles: true })); });
    expect((input("Allow all plugin data") as HTMLInputElement).checked).toBe(true);
    expect(input("Allow all plugin data").disabled).toBe(true);
  });
  it("keeps the sheet open with the kernel's refusal", async () => {
    const grant = { readOnly: true, workspaceIds: ["w1"], actionNames: null, preapprovedDestructive: false, os: [], openExternalUrl: false, fileRoots: [] };
    const { api, click, host } = await setup({ clients: [{ id: "c1", name: "Agent", createdAt: "", grant }] });
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Edit access of Agent"]')!.click());
    vi.mocked(api.update!).mockRejectedValueOnce(Error("Invalid API grant"));
    await click("Save");
    expect(host.querySelector('[role="dialog"] [role="alert"]')?.textContent).toBe("Invalid API grant");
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
