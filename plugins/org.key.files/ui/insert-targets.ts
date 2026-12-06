// Linked files' places for the `documents.insertTargets` seam: the .tex and Markdown files open
// in this window. The engine writes the output into the file itself (`Target::File`: it replaces
// the output's marked block, or adds it at the end, and writes a figure beside the file); the
// open editor saves its edits first and reads the file again after.
import type { InsertPlace, InsertTargetProvider } from "../../../apps/key-office/apps/key/src/renderer/contributions/insert-targets";

export const INSERTABLE = /\.(tex|ltx|md|markdown|qmd|rmd)$/i;

interface OpenFile {
  name: string;
  absPath: string;
  /** Saves pending edits. */
  flush(): Promise<void>;
  /** Reads the file again after the engine wrote it. */
  reload(): Promise<void>;
}

const open = new Map<string, OpenFile>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

/** A linked text file's editor opened (`file`) or closed (`null`), by file id. */
export function setOpenTextFile(id: string, file: OpenFile | null) {
  if (file && INSERTABLE.test(file.name)) open.set(id, file);
  else if (!open.delete(id)) return;
  changed();
}

export const fileInsertTargets: InsertTargetProvider = {
  places: () =>
    [...open].map(
      ([id, f]): InsertPlace => ({
        id: `file:${id}`,
        label: f.name,
        detail: "Replaces the output where it is in the file, else adds it at the end",
        icon: "file",
        target: "file",
        path: f.absPath,
        prepare: () => f.flush(),
        run: async (p) => {
          await f.reload();
          const placed = p.placed;
          const figure = placed?.files.length ? ", with the figure beside it" : "";
          return placed?.replaced ? `Updated in ${f.name}` : `Added at the end of ${f.name}${figure}`;
        },
      }),
    ),
  onChange: (listener) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};
