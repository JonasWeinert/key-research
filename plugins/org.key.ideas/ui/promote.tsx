// org.key.ideas's promote seam (api.ts `IdeasPromote`): Promote to idea, Add to idea… and the
// promoted marks, for the readers and the Highlights view (R9).
import { useEffect, useState } from "react";
import { announce } from "../../../apps/key-office/apps/key/src/renderer/a11y";
import { Popover } from "../../../apps/key-office/apps/key/src/renderer/shell-kit";
import { notesChanged } from "../../../apps/key-office/apps/key/src/renderer/note-events";
import { ideasAction, ideasChanged, onIdeasChanged } from "./actions";
import type { IdeaAdded, IdeaChooserProps, IdeaSummary } from "./api";

const highlights = (n: number) => (n === 1 ? "1 highlight" : `${n} highlights`);
const reason = (e: unknown) => String(e).replace(/^Error: /, "");

function changed() {
  ideasChanged();
  notesChanged();
}

export async function promote(workspaceId: string, annotationIds: string[]): Promise<IdeaAdded> {
  try {
    const idea = await ideasAction("ideas.promote", { workspaceId, annotationIds });
    changed();
    announce(`Promoted ${highlights(idea.added)} to the idea “${idea.title}”`);
    return idea;
  } catch (e) {
    announce(`Could not promote: ${reason(e)}`, { assertive: true });
    throw e;
  }
}

/** The ideas, re-read when one changes. */
export function useIdeas(workspaceId: string | undefined): IdeaSummary[] | null {
  const [ideas, setIdeas] = useState<IdeaSummary[] | null>(null);
  useEffect(() => {
    if (!workspaceId) return;
    let live = true;
    const load = () => void ideasAction("ideas.list", { workspaceId }).then((list) => live && setIdeas(list), () => live && setIdeas([]));
    load();
    const offIdeas = onIdeasChanged(load);
    window.addEventListener("key:notes-changed", load);
    return () => {
      live = false;
      offIdeas();
      window.removeEventListener("key:notes-changed", load);
    };
  }, [workspaceId]);
  return ideas;
}

export const promoted = (workspaceId: string, sourceId: string) => ideasAction("ideas.promoted", { workspaceId, sourceId });

/** The idea menu: New Idea from the highlights, then the ideas, newest first, filtered by words;
 *  choosing one adds the highlights to it. */
export function IdeaChooser({ workspaceId, annotationIds, anchor, onClose }: IdeaChooserProps) {
  const ideas = useIdeas(workspaceId);
  const [query, setQuery] = useState("");
  const words = query.trim().toLowerCase();
  const shown = (ideas ?? []).filter((idea) => !words || idea.title.toLowerCase().includes(words));
  const add = async (idea: IdeaSummary) => {
    onClose();
    try {
      const done = await ideasAction("ideas.attach", { workspaceId, ideaId: idea.id, annotationIds });
      changed();
      announce(done.added ? `Added ${highlights(done.added)} to “${done.title}”` : `“${done.title}” has these highlights already`);
    } catch (e) {
      announce(`Could not add to the idea: ${reason(e)}`, { assertive: true });
    }
  };
  const fresh = () => {
    onClose();
    void promote(workspaceId, annotationIds).catch(() => undefined);
  };
  const label = `Promote ${highlights(annotationIds.length)} to an idea`;
  return (
    <Popover anchor={anchor} onClose={onClose} label={label} width={280} className="kx-idea-chooser">
      <button type="button" onClick={fresh}>
        New Idea
      </button>
      {!!ideas?.length && <input className="kx-idea-filter" autoFocus value={query} placeholder="Find an idea" aria-label="Find an idea" onChange={(e) => setQuery(e.target.value)} />}
      {ideas && !!ideas.length && !shown.length && <p className="kx-idea-none">No idea matches.</p>}
      {shown.slice(0, 50).map((idea) => (
        <button key={idea.id} type="button" onClick={() => void add(idea)}>
          {idea.title}
        </button>
      ))}
    </Popover>
  );
}

type MenuRequest = { workspaceId: string; annotationIds: string[]; anchor: DOMRect | Element };
let request: ((next: MenuRequest) => void) | undefined;

/** Opens the idea menu from the app's host (the item menu's Promote to Idea…). */
export function openIdeaMenu(next: MenuRequest) {
  request?.(next);
}

/** The app-level place the item menu's idea menu opens in (contributions/hosts.tsx `app.end`). */
export function IdeaMenuHost() {
  const [open, setOpen] = useState<MenuRequest>();
  useEffect(() => {
    request = setOpen;
    return () => {
      if (request === setOpen) request = undefined;
    };
  }, []);
  return open ? <IdeaChooser {...open} onClose={() => setOpen(undefined)} /> : null;
}
