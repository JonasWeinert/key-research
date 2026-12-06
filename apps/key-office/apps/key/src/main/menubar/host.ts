// S9: what the menu bar's menus ask of the shell. shell-main.ts builds one from its own state
// for each rebuild; the menus themselves hold no state and import nothing of the shell.
import type { MenuItemConstructorOptions } from "electron";

export type MenuItem = MenuItemConstructorOptions;
export type Side = "left" | "right";

export interface MenubarHost {
  platform: NodeJS.Platform;
  /** Runs a renderer command in the focused window (`command:<id>` entries do this too). */
  command(id: string): void;
  /** Sends an event to the focused window's shell. */
  emit(channel: string, payload?: unknown): void;
  /** The workspaces to switch to (radio, the current one checked) or open in a new window. */
  workspaceItems(newWindow: boolean): MenuItem[];
  /** The workspaces window's own entries, when it exists. */
  launcher?: { newWorkspace(): void; openWorkspaceMenu(): MenuItem[]; showAll(): void; windowMenu(): MenuItem };
  /** Plugins' File menu entries by slot (Office's New Document, Print Document…). */
  pluginItems(slot: "file.open" | "file.share"): MenuItem[];
  file: {
    newTab(): void;
    newWindow(): void;
    open(): void;
    save(asNew: boolean): void;
    savePage(): void;
    moveTabToNewWindow(): void;
    closeTab(): void;
    closeOtherTabs(): void;
    closeGroup(): void;
    closeWindow(): void;
  };
  edit: { history(undo: boolean): void };
  view: {
    splitRight(): void;
    focusGroup(side: Side): void;
    moveToGroup(side: Side): void;
    equalizeGroups(): void;
    history(step: -1 | 1): void;
    stepTab(step: -1 | 1): void;
    allTabs(): void;
    pinTab(): void;
    selectTab(index: number): void;
    reload(): void;
  };
  go: { reopenClosed(): void };
}
