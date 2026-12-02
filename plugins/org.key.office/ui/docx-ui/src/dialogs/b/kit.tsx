// Dialogs B's building blocks are @key/office-kit's form kit (`@key/office-kit/dialogs/form`);
// `dialog` registers into the DOCX editor's registry.
import { dialog as kitDialog } from "@key/office-kit/dialogs/form";
import { docxRegistry, type DialogComponent } from "../../state/editor";

export * from "@key/office-kit/dialogs/form";

/** Registers a dialog and the engine commands that open it when run without the input they need. */
export function dialog(id: string, component: DialogComponent, launchers: Record<string, (params: unknown) => boolean> = {}): void {
  kitDialog(id, component, launchers, docxRegistry);
}
