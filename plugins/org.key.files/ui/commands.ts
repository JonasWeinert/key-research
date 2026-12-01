import type { SurfaceCommand } from "../../../apps/key-office/apps/key/src/renderer/commands/surface-commands";
export interface FileActions {
  find?: () => unknown; wrap?: () => unknown; reload?: () => unknown;
  openDefault?: () => unknown; reveal?: () => unknown; terminal?: () => unknown; run?: () => unknown;
}
export function fileCommands(actions: FileActions): SurfaceCommand[] {
  const titles: Record<keyof FileActions, string> = { find: "Find and replace", wrap: "Wrap lines", reload: "Reload from disk", openDefault: "Open in default app", reveal: "Reveal in Finder", terminal: "Open terminal here", run: "Run file" };
  const defaults: Record<keyof FileActions, string[]> = { find: ["Mod+f"], wrap: ["Alt+z"], reload: ["Mod+Shift+r"], openDefault: ["Mod+Alt+o"], reveal: ["Mod+Alt+r"], terminal: ["Ctrl+`"], run: ["Mod+Enter"] };
  return (Object.keys(actions) as (keyof FileActions)[]).filter(id => actions[id]).map(id => ({
    id: `files.${id}`, title: titles[id], category: "Files", allowInInput: true,
    keys: { mac: defaults[id], windows: defaults[id], linux: defaults[id] },
    run: () => actions[id]?.(),
  }));
}
