import { expect, it, vi } from "vitest";
import { fileCommands, registeredCommands, registerFileCommands } from "./command-shim";
it("registers D2 command contexts and bindings without global keyboard hooks", () => {
  const find = vi.fn(), terminal = vi.fn(); let active = true;
  const commands = fileCommands({ find, terminal }, () => active);
  const cleanup = registerFileCommands(commands);
  expect(registeredCommands()).toHaveLength(7);
  expect(commands.find.keys.mac).toEqual(["Meta+f"]); expect(commands.find.when).toBe("fileEditorFocus");
  expect(commands.terminal.when).toBe("connectedFolderFocus");
  commands.find.run(); expect(find).toHaveBeenCalledOnce();
  expect(commands.run.enabled()).toBe(false); expect(commands.run.run()).toBeUndefined();
  active = false; commands.find.run(); expect(find).toHaveBeenCalledOnce(); expect(commands.terminal.enabled()).toBe(false);
  active = true; commands.terminal.run(); expect(terminal).toHaveBeenCalledOnce();
  cleanup(); expect(registeredCommands()).toHaveLength(0);
});
