// What the design dialogs share: the seed a dialog was opened with, the selection, and picking files
// (the host's file dialog gives a path the engine reads; without one, the browser's gives bytes).
import { obj } from "@key/office-kit/dialogs/engine";
import type { EditorController } from "@key/office-kit/state/editor";
import "./design.css";

/** The dialog's seed: the engine's request params (`{kind, id, params}`), else the props themselves
 *  (`ui.dialog {name, …}`, or a command opened for its input: its params plus `command`). */
export function seedOf(props: Record<string, unknown> | undefined): Record<string, unknown> {
  const p = props ?? {};
  return p.kind === "dialog" && p.params && typeof p.params === "object" ? obj(p.params) : p;
}

/** The selected shapes' engine ids. */
export function selectedShapes(editor: EditorController): number[] {
  const s = editor.state.selection as { shapes?: unknown };
  return Array.isArray(s.shapes) ? s.shapes.filter((x): x is number => typeof x === "number") : [];
}

export const errorOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A file chosen in the browser's picker (several when `multiple`), or none. */
export function browse(accept: string, multiple = false): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.multiple = multiple;
    input.addEventListener("change", () => resolve(Array.from(input.files ?? [])));
    input.addEventListener("cancel", () => resolve([]));
    input.click();
  });
}

/** A file's bytes as base64 (the engine's `data`). */
export function base64Of(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(reader.error ?? new Error("The file could not be read"));
    reader.readAsDataURL(file);
  });
}

export type Picked = { path: string; name: string } | { data: string; name: string };

/** Files for a command: paths through the host's file dialog (one at a time), else their bytes. */
export async function pickFiles(editor: EditorController, filter: { name: string; extensions: string[] }, multiple = false): Promise<Picked[]> {
  if (editor.host.files) {
    const path = await editor.host.files.open({ filters: [filter] });
    return path ? [{ path, name: path.split(/[\\/]/).pop() || path }] : [];
  }
  const files = await browse(filter.extensions.map((e) => `.${e}`).join(","), multiple);
  return Promise.all(files.map(async (f) => ({ data: await base64Of(f), name: f.name })));
}
