// The DOCX editor's registry on @key/office-kit's EditorController: everything docx-ui registers
// (dialogs, panes, `ui.*` commands, ribbon groups, input dialogs) goes into `docxRegistry`, which
// falls back to the kit's own registrations. The controller, its snapshot and hooks are the kit's.
import { EditorRegistry, kitRegistry, type DialogComponent, type InputDialog, type PaneDefinition, type RibbonGroupDefinition, type UiCommand } from "@key/office-kit/state/editor";

export * from "@key/office-kit/state/editor";

export const docxRegistry = new EditorRegistry(kitRegistry);

export function registerDialog(id: string, component: DialogComponent): void {
  docxRegistry.registerDialog(id, component);
}
export function registerPane(def: PaneDefinition): void {
  docxRegistry.registerPane(def);
}
export function registerUiCommand(id: string, run: UiCommand): void {
  docxRegistry.registerUiCommand(id, run);
}
export function registerRibbonGroup(def: RibbonGroupDefinition): void {
  docxRegistry.registerRibbonGroup(def);
}
export function registerInputDialog(map: InputDialog): void {
  docxRegistry.registerInputDialog(map);
}
export function dialogFor(id: string): DialogComponent | undefined {
  return docxRegistry.dialogFor(id);
}
export function paneFor(id: string): PaneDefinition | undefined {
  return docxRegistry.paneFor(id);
}
export function ribbonGroupsFor(tab: string): RibbonGroupDefinition[] {
  return docxRegistry.ribbonGroupsFor(tab);
}
export function registeredUiCommands(): string[] {
  return docxRegistry.registeredUiCommands();
}
/** Every registered dialog id (the dev sweep walks them). */
export function registeredDialogs(): string[] {
  return docxRegistry.registeredDialogs();
}
/** Every registered pane. */
export function registeredPanes(): PaneDefinition[] {
  return docxRegistry.registeredPanes();
}
