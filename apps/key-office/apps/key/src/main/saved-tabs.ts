// Whether a saved tab's item is still there when a window restores its tabs, asked through the
// item's typed read (never a raw host command). A tab of a plugin that is turned off (its read is
// refused with plugin_disabled) is kept: the window draws it as "turned off" with a way to turn
// the plugin on (contributions/views.tsx, PluginOffView), and its content returns with it.
import { ActionRunError } from "../shared/actions";

/** The typed read that says whether a saved tab's item exists, and the saved field naming it. */
export const SAVED_TAB_READS: Readonly<Record<string, readonly [action: string, id: "noteId" | "canvasId" | "sourceId" | "fileId"]>> = {
  note: ["note.get", "noteId"],
  canvas: ["library.canvas.get", "canvasId"],
  source: ["library.source.get", "sourceId"],
  webpage: ["library.source.get", "sourceId"],
  // A linked folder's file (org.key.files); a terminal tab names only its folder and is kept.
  file: ["library.file.get", "fileId"],
};

type Run = (name: string, params: Record<string, unknown>) => Promise<unknown>;

/** "there", "gone", "off" (its plugin is turned off), or "unchecked" for a section with no read. */
export async function savedTabItem(run: Run, saved: { section: string; workspaceId?: string; noteId?: string; canvasId?: string; sourceId?: string; fileId?: string }): Promise<"there" | "gone" | "off" | "unchecked"> {
  const read = SAVED_TAB_READS[saved.section];
  if (!read) return "unchecked";
  const id = saved[read[1]];
  if (typeof id !== "string" || !id) return "gone";
  return run(read[0], { workspaceId: saved.workspaceId, id }).then(
    (item) => (item != null ? "there" : "gone"),
    (error) => (error instanceof ActionRunError && error.failure.code === "plugin_disabled" ? "off" : "gone"),
  );
}
