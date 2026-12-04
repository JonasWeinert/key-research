// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SiteAccess, type SiteAccessBridge, type SiteGrants } from "./SiteAccess";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root, host: HTMLDivElement;
afterEach(async () => { if (root) await act(async () => root.unmount()); host?.remove(); delete (globalThis as { key?: unknown }).key; });

async function setup(pluginId?: string, initial: SiteGrants = { "org.key.springer": ["https://link.springer.com", "https://www.nature.com"], "com.example.tags": ["https://example.org"] }) {
  let grants = structuredClone(initial);
  const bridge: SiteAccessBridge = {
    siteGrants: vi.fn(async () => structuredClone(grants)),
    revokeSiteGrant: vi.fn(async (plugin, site) => {
      if (site) grants[plugin] = grants[plugin].filter((s) => s !== site); else delete grants[plugin];
      grants = Object.fromEntries(Object.entries(grants).filter(([, s]) => s.length));
      return structuredClone(grants);
    }),
  };
  // The kernel names installed and WASM plugins.
  (globalThis as { key?: unknown }).key = { kernelPlugins: async () => ({ plugins: [{ id: "com.example.tags", name: "Tags" }] }) };
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  await act(async () => root.render(<SiteAccess pluginId={pluginId} bridge={bridge} nameOf={(id) => (id === "org.key.springer" ? "Springer" : id)} />));
  const press = async (label: string) => act(async () => host.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!.click());
  return { bridge, press };
}

describe("Settings › Plugins › Site access", () => {
  it("lists every plugin's sites and withdraws one, then all of a plugin's", async () => {
    const { bridge, press } = await setup();
    expect(host.querySelector("h3, .kx-settings-group-title")?.textContent ?? host.textContent).toContain("Site access");
    expect(host.querySelector('[aria-label="Sites of Springer"]')?.textContent).toContain("link.springer.com");
    expect(host.querySelector('[aria-label="Sites of Tags"]')?.textContent).toContain("example.org");
    expect(host.querySelector('[aria-label="Withdraw all sites of Tags"]')).toBeNull();
    await press("Withdraw www.nature.com from Springer");
    expect(bridge.revokeSiteGrant).toHaveBeenCalledWith("org.key.springer", "https://www.nature.com");
    expect(host.textContent).not.toContain("www.nature.com");
    await press("Withdraw example.org from Tags");
    expect(host.querySelector('[aria-label="Sites of Tags"]')).toBeNull();
    await press("Withdraw link.springer.com from Springer");
    expect(host.textContent).toContain("No plugin has been allowed on a web site.");
  });

  it("on a plugin's page shows only its sites, with Withdraw All", async () => {
    const { bridge, press } = await setup("org.key.springer");
    expect(host.textContent).not.toContain("example.org");
    await press("Withdraw all sites of Springer");
    expect(bridge.revokeSiteGrant).toHaveBeenCalledWith("org.key.springer", undefined);
    expect(host.textContent).not.toContain("Site access");
  });

  it("shows the kernel's refusal", async () => {
    const { bridge, press } = await setup();
    vi.mocked(bridge.revokeSiteGrant).mockRejectedValueOnce(Error("Key's kernel is not running"));
    await press("Withdraw all sites of Springer");
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Key's kernel is not running");
  });
});
