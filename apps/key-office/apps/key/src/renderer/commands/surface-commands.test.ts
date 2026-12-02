// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { CommandRegistry } from "./registry";
import { activeSurface, registerSurfaceCommands } from "./surface-commands";
import { fileCommands } from "../../../../../../../plugins/org.key.files/ui/commands";
it("shares command ids across tabs, inherits parent actions and retains the palette target", async () => {
  const registry = new CommandRegistry(), first = document.createElement("section"), second = document.createElement("section"), inner = document.createElement("div"), palette = document.createElement("div");
  first.tabIndex = second.tabIndex = inner.tabIndex = palette.tabIndex = 0; palette.className = "kx-palette";
  first.append(inner); document.body.append(first, second, palette);
  const reload = vi.fn(), find = vi.fn(), otherFind = vi.fn();
  const off = [registerSurfaceCommands("files", first, fileCommands({ reload }), registry), registerSurfaceCommands("files", inner, fileCommands({ find }), registry), registerSurfaceCommands("files", second, fileCommands({ find: otherFind }), registry)];
  try {
    expect(registry.list()).toHaveLength(2);
    inner.focus(); expect(activeSurface(registry)).toBe("files");
    const context = { surface: activeSurface(registry) };
    expect(await registry.execute("files.reload", context)).toBe(true); expect(reload).toHaveBeenCalledOnce();
    await registry.execute("files.find", context); expect(find).toHaveBeenCalledOnce();
    palette.focus(); await registry.execute("files.find", context); expect(find).toHaveBeenCalledTimes(2);
    second.focus(); await registry.execute("files.find", context); expect(otherFind).toHaveBeenCalledOnce();
    expect(await registry.execute("files.reload", context)).toBe(false);
    second.hidden = true; expect(registry.available("files.find", context)).toBe(false);
  } finally { off.forEach(dispose => { dispose(); dispose(); }); first.remove(); second.remove(); palette.remove(); }
  expect(registry.list()).toHaveLength(0);
});
it("registers only implemented actions with portable metadata in the single registry", () => {
  const commands = fileCommands({ find: vi.fn(), terminal: vi.fn() });
  expect(commands.map(c => c.id)).toEqual(["files.find", "files.terminal"]);
  expect(commands[0].keys?.mac).toEqual(["Mod+f"]);
});
