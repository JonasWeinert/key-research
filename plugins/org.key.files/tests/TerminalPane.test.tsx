// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { actionHost, FILE_ROUTES } from "../../../apps/key-office/apps/key/src/renderer/test-action-host";
const mocks = vi.hoisted(() => ({ terminals: [] as any[] }));
vi.mock("@xterm/xterm", () => ({ Terminal: class { cols = 80; rows = 24; options: any; onInput?: (s: string) => void; disposed = false; bytes: Uint8Array[] = []; constructor(options: any) { this.options = options; mocks.terminals.push(this); } loadAddon() {} open() {} write(bytes: Uint8Array) { this.bytes.push(bytes); } onData(fn: (s: string) => void) { this.onInput = fn; return { dispose() {} }; } clear() {} dispose() { this.disposed = true; } } }));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));
vi.mock("@xterm/addon-web-links", () => ({ WebLinksAddon: class {} }));
import TerminalPane from "../ui/TerminalPane";
it("renders a themed xterm, forwards input and retains the exit status until closed", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} }); vi.stubGlobal("matchMedia", () => ({ addEventListener() {}, removeEventListener() {} }));
  document.documentElement.style.setProperty("--kx-bg", "rgb(12, 13, 14)"); document.documentElement.style.setProperty("--kx-text", "rgb(240, 241, 242)");
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const invoke = vi.fn(async (command: string) => command === "file_terminal_poll" ? { data: [79, 75], dropped: 2, exitCode: 7, eof: true } : undefined);
  const fake = actionHost(invoke as never, FILE_ROUTES); fake.install(); const typed = fake.invoke;
  try {
    await act(async () => root.render(<React.StrictMode><TerminalPane workspaceId="w" session={7} /></React.StrictMode>));
    const term = mocks.terminals.at(-1); expect(term.options.theme.background).toBeTruthy(); expect([...term.bytes[0]]).toEqual([79, 75]);
    expect(host.querySelector('[role="status"]')?.textContent).toBe("Exited with status 7"); expect(host.textContent).toContain("2 bytes");
    await act(async () => { term.onInput("pwd\r"); }); expect(invoke).toHaveBeenCalledWith("file_terminal_input", { session: 7, text: "pwd\r" }, "w");
    await act(async () => root.unmount()); expect(term.disposed).toBe(true); expect(invoke.mock.calls.filter(([cmd]) => cmd === "file_terminal_close")).toHaveLength(1);
  } finally { host.remove(); document.documentElement.removeAttribute("style"); vi.unstubAllGlobals(); }
});
