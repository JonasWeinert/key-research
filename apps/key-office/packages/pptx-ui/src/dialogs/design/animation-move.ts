// Animations › Timing › Move Earlier / Move Later (`animation.move {by: ±1}` on the ribbon): the
// selected object's animation moves one place in the slide's order. The engine takes the
// animation's `index` and where it goes (`to`); with those given the command goes straight on.
import { query } from "@key/office-kit/dialogs/engine";
import type { EditorController } from "@key/office-kit/state/editor";
import { registerUiCommand } from "../../state/controller";
import { selectedShapes } from "./common";
import { readAnimations, targetAnimation, type AnimationState } from "./util";

/** `{index, to}` for moving the animation of `selected` by `by` places, or null when it can't move. */
export function moveTarget(list: AnimationState[], selected: number[], by: number): { index: number; to: number } | null {
  const a = targetAnimation(list, selected);
  if (!a) return null;
  const to = a.index + by;
  return to >= 0 && to < list.length && to !== a.index ? { index: a.index, to } : null;
}

registerUiCommand("animation.move", async (editor: EditorController, params?: unknown) => {
  const p = (params ?? {}) as { by?: number; index?: number; to?: number };
  let target: { index: number; to: number } | null = typeof p.index === "number" && typeof p.to === "number" ? { index: p.index, to: p.to } : null;
  if (!target) {
    const list = readAnimations(await query(editor, "animation.get", {}));
    target = moveTarget(list, selectedShapes(editor), typeof p.by === "number" ? p.by : -1);
    if (!target) return;
  }
  const { patch } = await editor.client.run("cmd.run", { doc: editor.state.doc, id: "animation.move", params: target });
  editor.apply(patch);
});
