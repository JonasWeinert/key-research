// The design, insert and show dialogs a command opens when run without the input it needs (egui's
// dialogs for `{}` params): Slide Size for `design.slideSize {}`, Insert Table for `insert.table`
// without a size, Set Up Show for `show.setup {}`, and so on. Ones the engine opens itself
// (`design.colors {}`, `design.fonts {}`, `insert.photoAlbum` without pictures) aren't listed.
import { registerInputDialog } from "../../state/controller";

type P = Record<string, unknown>;
const has = (p: P, k: string) => p[k] !== undefined && p[k] !== null;
const any = (p: P, keys: string[]) => keys.some((k) => has(p, k));
const none = (p: P) => Object.keys(p).length === 0;

export function designInputDialog(id: string, params: unknown): string | null {
  const p = (params && typeof params === "object" && !Array.isArray(params) ? params : {}) as P;
  switch (id) {
    case "design.slideSize": return any(p, ["preset", "w", "h", "orientation"]) ? null : "slideSize";
    case "design.headerFooter": return none(p) ? "headerFooter" : null;
    case "insert.table": return has(p, "rows") && has(p, "cols") ? null : "table";
    case "insert.icon": return has(p, "name") ? null : "icons";
    case "insert.zoom": return any(p, ["slides", "sections"]) || p.kind === "summary" ? null : "zoomInsert";
    case "show.setup": return none(p) ? "setupShow" : null;
    case "show.customShow": return has(p, "name") ? null : "customShow";
    case "slide.fromOutline": return has(p, "text") ? null : "outline";
    case "slide.reuse": return any(p, ["path", "data"]) ? null : "reuseSlides";
    case "transition.options": return has(p, "option") ? null : "transitionOptions";
    case "animation.options": return any(p, ["option", "textBuild", "path"]) ? null : "animationOptions";
    case "animation.timing": return none(p) ? "animationOptions" : null;
    default: return null;
  }
}

registerInputDialog(designInputDialog);
