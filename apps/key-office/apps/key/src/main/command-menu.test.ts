import { expect, it, vi } from "vitest";
import { menuCommands, projectCommandMenus } from "./command-menu";
it("projects current metadata and remaps without altering unrelated native routes", () => {
  const native = vi.fn(), run = vi.fn();
  const menu = [{ label: "Go", submenu: [{ id: "command:search", label: "Old search", accelerator: "CmdOrCtrl+F", click: native }, { label: "Print", click: native }] }];
  const commands = menuCommands([{ id: "search", title: "Search everything…", keys: { mac: ["Mod+Shift+f"], windows: ["Mod+Shift+f"] } }]);
  const projected = projectCommandMenus(menu, commands, { search: ["Mod+Alt+f"] }, "mac", run);
  expect(projected[0].submenu[0].accelerator).toBe("Command+Alt+F");
  projected[0].submenu[0].click!(); expect(run).toHaveBeenCalledWith("search"); expect(native).not.toHaveBeenCalled();
  projected[0].submenu[1].click!(); expect(native).toHaveBeenCalledOnce();
  expect(menu[0].submenu[0].label).toBe("Old search");
  expect(projectCommandMenus(menu, commands, { search: [] }, "windows", run)[0].submenu[0].accelerator).toBeUndefined();
});
it("rejects malformed metadata and leaves unregistered routes intact", () => {
  expect(menuCommands([null, { id: "bad id", title: "Bad" }])).toEqual([]);
  const legacy = vi.fn(); const item = { id: "command:future", accelerator: "CmdOrCtrl+X", click: legacy };
  expect(projectCommandMenus([item], [], {}, "mac", () => {})[0]).toEqual(item);
  expect(menuCommands([{ id: "safe", title: "Safe", keys: { mac: ["invalid+key"] } }])[0].keys?.mac).toEqual([]);
});
it("does not install conflicting native accelerators", () => {
  const commands = menuCommands(["a", "b"].map(id => ({ id, title: id, keys: { mac: ["Mod+k"] } })));
  const menu: { id: string; accelerator?: string }[] = commands.map(c => ({ id: `command:${c.id}` }));
  const projected = projectCommandMenus(menu, commands, {}, "mac", () => {});
  expect(projected.every(item => item.accelerator === undefined)).toBe(true);
});
