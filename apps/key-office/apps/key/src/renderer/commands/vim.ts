import { type CommandContext, type CommandRegistry } from "./registry";
export type VimIntent =
  | { type: "move"; direction: "down" | "up" | "left" | "right"; count: number; extend: boolean }
  | { type: "edge"; end: boolean; extend: boolean }
  | { type: "open" }
  | { type: "search" }
  | { type: "colon" }
  | { type: "operator"; operator: "delete" | "copy" | "paste" | "undo" | "redo" }
  | { type: "escape" };
export interface VimPress { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; isComposing?: boolean; repeat?: boolean }
/** Normal-mode grammar only. A surface explicitly opts into each intent before it is consumed. */
export class VimKeys {
  private pending = "";
  private count = "";
  private visual = false;
  private last = 0;
  reset() { this.pending = ""; this.count = ""; this.visual = false; }
  press(event: VimPress, now = Date.now()): { consumed: boolean; intent?: VimIntent } {
    if (event.isComposing || event.metaKey || event.altKey || (event.ctrlKey && event.key.toLowerCase() !== "r")) { this.reset(); return { consumed: false }; }
    if (now - this.last > 1200) { this.pending = ""; this.count = ""; }
    this.last = now;
    if (event.key === "Escape") { this.reset(); return { consumed: true, intent: { type: "escape" } }; }
    if (event.ctrlKey && event.key.toLowerCase() === "r") return { consumed: true, intent: { type: "operator", operator: "redo" } };
    if (/^[1-9]$/.test(event.key) || (this.count && event.key === "0")) {
      this.count = (this.count + event.key).slice(0, 3); return { consumed: true };
    }
    const count = Math.min(999, Number(this.count) || 1); this.count = "";
    if (event.key === "v") { this.visual = !this.visual; this.pending = ""; return { consumed: true }; }
    const direction = ({ j: "down", k: "up", h: "left", l: "right" } as const)[event.key as "j"];
    if (direction) { this.pending = ""; return { consumed: true, intent: { type: "move", direction, count, extend: this.visual } }; }
    if (event.key === "g") {
      if (this.pending !== "g") { this.pending = "g"; return { consumed: true }; }
      this.pending = ""; return { consumed: true, intent: { type: "edge", end: false, extend: this.visual } };
    }
    if (event.key === "G") { this.pending = ""; return { consumed: true, intent: { type: "edge", end: true, extend: this.visual } }; }
    if (event.key === "d" || event.key === "y") {
      if (this.pending !== event.key && !this.visual) { this.pending = event.key; return { consumed: true }; }
      this.pending = ""; this.visual = false;
      return { consumed: true, intent: { type: "operator", operator: event.key === "d" ? "delete" : "copy" } };
    }
    this.pending = "";
    const intent: VimIntent | undefined = event.key === "/" ? { type: "search" } : event.key === ":" ? { type: "colon" } : event.key === "Enter" ? { type: "open" } : event.key === "p" ? { type: "operator", operator: "paste" } : event.key === "u" ? { type: "operator", operator: "undo" } : event.key === "x" ? { type: "operator", operator: "delete" } : undefined;
    if (!intent) { this.count = ""; return { consumed: false }; }
    return { consumed: true, intent };
  }
}
export function colonCommands(registry: CommandRegistry, input: string, context: CommandContext) {
  const query = input.replace(/^:/, "").trim().toLowerCase();
  const available = registry.list().filter(spec => registry.available(spec.id, context));
  const exact = available.find(spec => spec.id.toLowerCase() === query || spec.title.toLowerCase() === query);
  return exact ? [exact] : available.filter(spec => `${spec.id} ${spec.title} ${spec.category}`.toLowerCase().includes(query));
}
