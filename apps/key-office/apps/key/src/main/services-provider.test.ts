import { describe, expect, it, vi } from "vitest";
import { servicesProvider } from "./services-provider";

describe("a plugin's Services menu entry in main", () => {
  it("runs the plugin's action with the text and answers the kernel", async () => {
    const run = vi.fn(async () => ({ ok: true as const, result: { text: "HELLO" } }));
    const reply = vi.fn(async () => ({}));
    const provide = servicesProvider({ run, reply });
    await provide({ request: 3, pluginId: "org.example.upper", action: "org.example.upper.run", text: "hello", returnsText: true });
    expect(run).toHaveBeenCalledWith("org.example.upper.run", { text: "hello" });
    expect(reply).toHaveBeenCalledWith({ request: 3, text: "HELLO" });
    // An entry that returns nothing leaves the selection; a refusal goes back as an error.
    await provide({ request: 4, pluginId: "p", action: "p.run", text: "x", returnsText: false });
    expect(reply).toHaveBeenLastCalledWith({ request: 4 });
    run.mockResolvedValueOnce({ ok: false, error: { action: "p.run", code: "plugin_disabled", message: "p is turned off" } } as never);
    await provide({ request: 5, pluginId: "p", action: "p.run", text: "x", returnsText: true });
    expect(reply).toHaveBeenLastCalledWith({ request: 5, error: "p is turned off" });
  });
});
