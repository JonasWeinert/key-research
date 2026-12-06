// The Ideas view (I1): the workspace's ideas, notes of kind idea, newest first, each with how many
// highlights it gathers and from how many sources. Opening one opens its note.
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { plural } from "../../../apps/key-office/apps/key/src/renderer/shell-kit";
import { useIdeas } from "./promote";
import "./ideas.css";

export default function IdeasPage({ workspaceId }: { workspaceId: string }) {
  const ideas = useIdeas(workspaceId);
  return (
    <section className="kx-ideas" aria-labelledby="kx-ideas-title">
      <header className="kx-ideas-head">
        <h1 id="kx-ideas-title">Ideas</h1>
        <span className="kx-ideas-count">{ideas ? plural(ideas.length, "idea") : "Loading…"}</span>
      </header>
      {ideas && !ideas.length && (
        <div className="kx-ideas-empty">
          <Icon name="idea" size={24} />
          <p>No ideas yet. Choose highlights in a reader or in Highlights, then Promote to Idea.</p>
        </div>
      )}
      {!!ideas?.length && (
        <ul className="kx-ideas-list">
          {ideas.map((idea) => (
            <li key={idea.id}>
              <button type="button" className="kx-ideas-row" onClick={() => void shellUi.openContent({ section: "note", workspaceId, noteId: idea.id, title: idea.title })}>
                <Icon name="idea" size={16} />
                <span className="kx-ideas-name">{idea.title}</span>
                <span className="kx-ideas-meta">
                  {plural(idea.highlights, "highlight")} · {plural(idea.sources, "source")}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
