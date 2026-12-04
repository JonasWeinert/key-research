// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PluginSecrets, type PluginSecretInfo, type PluginSecretsBridge } from "./PluginSecrets";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root, host: HTMLDivElement;
afterEach(async () => { if (root) await act(async () => root.unmount()); host?.remove(); });

const type = (input: HTMLInputElement, text: string) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
  input.dispatchEvent(new Event("input", { bubbles: true }));
};

describe("Settings › Plugins › Secrets", () => {
  it("adds and removes a plugin's secret and never shows its value", async () => {
    let list: PluginSecretInfo[] = [];
    const bridge: PluginSecretsBridge = {
      pluginSecrets: vi.fn(async () => list),
      setPluginSecret: vi.fn(async (_p, name, value) => {
        list = value ? [{ name, hint: value.slice(-4), updatedAt: 1 }] : list.filter((s) => s.name !== name);
        return list;
      }),
    };
    host = document.createElement("div"); document.body.append(host); root = createRoot(host);
    await act(async () => root.render(<PluginSecrets pluginId="com.example.p" pluginName="P" bridge={bridge} />));
    expect(host.textContent).toContain("None set");
    await act(async () => {
      type(host.querySelector<HTMLInputElement>('[aria-label="Secret name"]')!, "api-key");
      type(host.querySelector<HTMLInputElement>('[aria-label="Secret value"]')!, "abcd1234");
    });
    await act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Save")!.click());
    expect(bridge.setPluginSecret).toHaveBeenCalledWith("com.example.p", "api-key", "abcd1234");
    expect(host.textContent).toContain("api-key");
    expect(host.textContent).not.toContain("abcd1234");
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Remove api-key"]')!.click());
    expect(bridge.setPluginSecret).toHaveBeenLastCalledWith("com.example.p", "api-key", "");
    expect(host.textContent).toContain("None set");
  });
});
