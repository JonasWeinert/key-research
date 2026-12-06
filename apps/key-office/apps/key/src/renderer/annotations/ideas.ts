// R9: what the readers and the Highlights view draw of org.key.ideas, through its seam
// `org.key.ideas.promote`: the idea menu, and which highlights are promoted (the reader's
// "promoted" mark). While the plugin is off the seam is empty: no menu and no marks.
import { useEffect, useState } from "react";
import { useSeam } from "../contributions/seams";
import type { IdeasPromote } from "../../../../../../../plugins/org.key.ideas/ui/api";

export type { IdeasPromote };

/** The ideas seam while org.key.ideas is on. */
export const useIdeas = () => useSeam<IdeasPromote>("org.key.ideas.promote");

/** A source's promoted highlights: highlight id → the titles of the ideas quoting it, kept current. */
export function usePromotedIdeas(workspaceId: string | undefined, sourceId: string | undefined): ReadonlyMap<string, string[]> {
  const ideas = useIdeas();
  const [marks, setMarks] = useState<ReadonlyMap<string, string[]>>(new Map());
  useEffect(() => {
    setMarks(new Map());
    if (!ideas || !workspaceId || !sourceId) return;
    let live = true;
    const load = () =>
      void ideas.promoted(workspaceId, sourceId).then(
        (found) => {
          if (!live) return;
          const next = new Map<string, string[]>();
          for (const mark of Array.isArray(found) ? found : []) next.set(mark.highlightId, [...(next.get(mark.highlightId) ?? []), mark.ideaTitle]);
          setMarks(next);
        },
        () => undefined,
      );
    load();
    const off = ideas.onChange(load);
    window.addEventListener("key:notes-changed", load);
    return () => {
      live = false;
      off();
      window.removeEventListener("key:notes-changed", load);
    };
  }, [ideas, workspaceId, sourceId]);
  return marks;
}

/** "Promoted to “A” and “B”", for a highlight's details. */
export function promotedText(titles: readonly string[] | undefined): string {
  if (!titles?.length) return "";
  const quoted = titles.map((t) => `“${t}”`);
  return `Promoted to ${quoted.length === 1 ? quoted[0] : `${quoted.slice(0, -1).join(", ")} and ${quoted.at(-1)}`}`;
}
