// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import CliSettings, { adminCommand, pathCommand } from "./CliSettings";
import type { CliInstallBridge, CliInstallStatus } from "../shared/cli-install";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root, host: HTMLDivElement;
afterEach(async () => { if (root) await act(async () => root.unmount()); host?.remove(); });

const local = { dir: "/Users/me/.local/bin", label: "~/.local/bin", writable: true, onPath: false, installed: "none" as const };
const system = { dir: "/usr/local/bin", label: "/usr/local/bin", writable: false, onPath: true, installed: "none" as const };
async function setup(initial: CliInstallStatus) {
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  let state = structuredClone(initial);
  const api: CliInstallBridge = {
    status: vi.fn(async () => structuredClone(state)),
    install: vi.fn(async (dir) => { state.locations = state.locations.map((l) => l.dir === dir ? { ...l, installed: "key", target: state.binary! } : l); return structuredClone(state); }),
    uninstall: vi.fn(async (dir) => { state.locations = state.locations.map((l) => l.dir === dir ? { ...l, installed: "none" } : l); return structuredClone(state); }),
  };
  await act(async () => root.render(<CliSettings api={api} />));
  const click = async (label: string) => act(async () => { [...host.querySelectorAll("button")].find((b) => b.textContent === label)!.click(); });
  const code = (label: string) => host.querySelector(`[aria-label="${label}"]`)?.textContent;
  return { api, click, code };
}

describe("Command Line settings", () => {
  it("installs into ~/.local/bin and shows the PATH line for the shell", async () => {
    const { api, click, code } = await setup({ binary: "/Applications/Key.app/Contents/Resources/bin/key", shell: "zsh", locations: [local, system] });
    expect(host.textContent).toContain("Not installed");
    expect(code("PATH command")).toBeUndefined();
    await click("Install Command-Line Tool");
    expect(code("PATH command")).toBe(`echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc`);
    expect(api.install).toHaveBeenCalledWith(local.dir);
    expect(host.textContent).toContain("Installed~/.local/bin/key");
    await click("Uninstall");
    expect(api.uninstall).toHaveBeenCalledWith(local.dir);
    expect(host.textContent).toContain("Not installed");
  });

  it("offers the sudo command where Key can't write", async () => {
    const { code } = await setup({ binary: "/Applications/Key.app/Contents/Resources/bin/key", shell: "zsh", locations: [system, local] });
    expect(code("Install command")).toBe("sudo ln -sf '/Applications/Key.app/Contents/Resources/bin/key' /usr/local/bin/key");
    expect([...host.querySelectorAll("button")].find((b) => b.textContent === "Install Command-Line Tool")?.disabled).toBe(true);
  });

  it("says when the build has no tool", async () => {
    await setup({ binary: null, shell: "zsh", locations: [local] });
    expect(host.textContent).toContain("Not included in this build");
    expect(host.textContent).not.toContain("Get started");
  });

  it("writes PATH lines for bash and fish", () => {
    expect(pathCommand("bash", local)).toBe(`echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.bash_profile`);
    expect(pathCommand("fish", local)).toBe("fish_add_path $HOME/.local/bin");
    expect(adminCommand("/x/key", system)).toBe("sudo ln -sf '/x/key' /usr/local/bin/key");
  });
});
