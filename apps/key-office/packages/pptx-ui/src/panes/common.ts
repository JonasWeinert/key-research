// What PowerPoint's panes share: registering on the PPTX registry, reading the deck's theme
// colours and the selected shape, and running commands with their failure shown in the pane.
import "./panes.css";
import { setThemeColors } from "@key/office-kit/dialogs/color";
import { onEditor as kitOnEditor, pane as kitPane, read, type PaneSpec } from "@key/office-kit/panes/kit";
import type { EditorController } from "@key/office-kit/state/editor";
import type { ShapeFormat } from "../engine/protocol";
import { pptxRegistry } from "../state/controller";
import { FALLBACK_THEME, type Theme } from "./model";

/** Registers a pane on the PPTX registry (right side, PowerPoint's). */
export function pane(spec: PaneSpec): void {
  kitPane(spec, pptxRegistry);
}
/** Runs `hook` for each PPTX editor a pane column shows. */
export function onEditor(hook: (editor: EditorController) => () => void): void {
  kitOnEditor(hook, pptxRegistry);
}

/** The deck's current theme colours (`design.variants`: the applied variant's twelve). */
export async function deckTheme(editor: EditorController): Promise<Theme> {
  try {
    const v = await read<{ current?: number; variants?: { colors?: string[] }[] }>(editor, "design.variants");
    const colors = v?.variants?.[v.current ?? 0]?.colors;
    if (Array.isArray(colors) && colors.length >= 10) {
      // The colour fields' palettes show the deck's theme.
      setThemeColors(colors.slice(0, 10));
      return colors;
    }
  } catch {
    /* the default theme */
  }
  return FALLBACK_THEME;
}

/** The selected shape as the patch describes it (`format.shape`; `format.extra.shape` on older hosts). */
export function selectedShape(editor: EditorController): ShapeFormat | null {
  const f = editor.state.format as { shape?: ShapeFormat; extra?: { shape?: ShapeFormat } };
  return f.shape ?? f.extra?.shape ?? null;
}

/** The selected shapes' engine ids (the deck's selection geometry has them). */
export function selectedIds(selection: unknown): number[] {
  const s = (selection ?? {}) as { shapes?: unknown };
  return Array.isArray(s.shapes) ? s.shapes.filter((x): x is number => typeof x === "number") : [];
}
/** The selected ids as one string (a stable `useEditorState` value). */
export const selectionKey = (selection: unknown) => selectedIds(selection).join(",");

export const errorOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Runs one engine command and applies its patch (no input dialogs: the pane has the input). */
export async function runIn(editor: EditorController, id: string, params?: unknown): Promise<unknown> {
  const { value, patch } = await editor.client.run("cmd.run", { doc: editor.state.doc, id, params });
  editor.apply(patch);
  return value;
}

/** A picture for a fill: a path the engine reads (the host's file dialog), else the bytes (base64). */
export async function pickPicture(editor: EditorController): Promise<Record<string, unknown> | null> {
  const filter = { name: "Pictures", extensions: ["png", "jpg", "jpeg", "gif", "bmp", "tif", "tiff", "webp", "svg", "emf", "wmf"] };
  if (editor.host.files) {
    const path = await editor.host.files.open({ filters: [filter] });
    return path ? { picture: true, path } : null;
  }
  const file = await new Promise<File | null>((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = filter.extensions.map((e) => `.${e}`).join(",");
    input.addEventListener("change", () => resolve(input.files?.[0] ?? null));
    input.addEventListener("cancel", () => resolve(null));
    input.click();
  });
  if (!file) return null;
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(reader.error ?? new Error("The picture could not be read"));
    reader.readAsDataURL(file);
  });
  return { picture: data, name: file.name };
}

/** A per-session memory of pane choices (tabs, folded sections). */
const memory = new Map<string, unknown>();
export function remembered<T>(key: string, fallback: T): T {
  return (memory.has(key) ? memory.get(key) : fallback) as T;
}
export function remember(key: string, value: unknown): void {
  memory.set(key, value);
}
