import { afterEach, expect, it, vi } from "vitest";
import { TerminalController } from "../ui/terminal-controller";
import { typedHost, FILE_ROUTES } from "../../../apps/key-office/apps/key/src/renderer/test-action-host";
afterEach(() => vi.useRealTimers());
const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
it("owns one PTY across effect replay, forwards bytes/input/size and reports exit", async () => {
  vi.useFakeTimers(); let polls = 0;
  const invoke = vi.fn(async (command: string) => command === "file_terminal_open" ? { session: 7 } : command === "file_terminal_poll" ? (++polls === 1 ? { data: [226, 130], dropped: 4, exitCode: null, eof: false } : { data: [172], dropped: 0, exitCode: 3, eof: true }) : undefined);
  const data = vi.fn(), status = vi.fn(), error = vi.fn(), c = (typedHost(invoke, FILE_ROUTES), new TerminalController("workspace", { folderId: "folder", dir: "src" }));
  const off1 = c.connect({ data, status, error }); off1(); const off2 = c.connect({ data, status, error }); await settle();
  expect(invoke.mock.calls.filter(([cmd]) => cmd === "file_terminal_open")).toHaveLength(1);
  expect([...data.mock.calls[0][0]]).toEqual([226, 130]);
  await c.input("printf 'hello'\r"); await c.resize(120, 35);
  expect(invoke).toHaveBeenCalledWith("file_terminal_input", { session: 7, text: "printf 'hello'\r" }, "workspace");
  expect(invoke).toHaveBeenCalledWith("file_terminal_resize", { session: 7, cols: 120, rows: 35 }, "workspace");
  await vi.advanceTimersByTimeAsync(60); expect(status.mock.calls.at(-1)?.[0].exitCode).toBe(3); expect([...data.mock.calls[1][0]]).toEqual([172]);
  await vi.advanceTimersByTimeAsync(600); expect(polls).toBe(2); expect(error).not.toHaveBeenCalled();
  off2(); await settle(); await c.close(); expect(invoke.mock.calls.filter(([cmd]) => cmd === "file_terminal_close")).toHaveLength(1);
});
it("closes a PTY that finishes opening after the pane was removed", async () => {
  let resolve!: (value: { session: number }) => void;
  const opened = new Promise<{ session: number }>(r => { resolve = r; });
  const invoke = vi.fn(async (command: string) => command === "file_terminal_open" ? opened : undefined);
  const data = vi.fn(), c = (typedHost(invoke, FILE_ROUTES), new TerminalController("w", { folderId: "f" })); const off = c.connect({ data, status() {}, error() {} });
  off(); await settle(); resolve({ session: 9 }); await settle();
  expect(invoke).toHaveBeenCalledWith("file_terminal_close", { session: 9 }, "w"); expect(data).not.toHaveBeenCalled(); expect(invoke.mock.calls.some(([command]) => command === "file_terminal_poll")).toBe(false);
});
