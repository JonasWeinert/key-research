// Design Ideas: DeckCraft's Designer stays off in Key (no pane). The ribbon's Design Ideas buttons
// (Home › Designer, Design › Designer) run `design.applyIdea` without an idea; that says so calmly
// instead of failing. An idea named by id (agents, scripts) still goes to the engine.
import { alert } from "@key/office-kit/dialogs/prompt";
import { pptxRegistry } from "../state/controller";
import { runIn } from "./common";

export const DESIGN_IDEAS_OFF = "Design Ideas aren't available in Key. Use Design › Themes and Variants to restyle your slides.";

pptxRegistry.registerUiCommand("design.applyIdea", async (editor, params) => {
  const p = (params ?? {}) as { id?: unknown };
  if (typeof p.id === "string" && p.id) {
    await runIn(editor, "design.applyIdea", params);
    return;
  }
  if (editor.host.notify) editor.host.notify(DESIGN_IDEAS_OFF, "info");
  else await alert({ title: "Design Ideas", message: DESIGN_IDEAS_OFF });
});
