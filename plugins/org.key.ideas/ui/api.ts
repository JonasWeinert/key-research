// What org.key.ideas offers other plugins' UI, through the renderer seam `org.key.ideas.promote`
// (contributions/seams.ts). Consumers import these types only (`import type`); while the plugin is
// off the seam is empty and their Promote entries and promoted marks are not drawn.
import type { ComponentType } from "react";

/** An idea, as the Ideas view lists it. */
export interface IdeaSummary {
  id: string;
  title: string;
  updatedAt: number;
  highlights: number;
  sources: number;
}

/** A highlight promoted to an idea. */
export interface PromotedMark {
  highlightId: string;
  ideaId: string;
  ideaTitle: string;
}

/** What a promotion or an attachment did. */
export interface IdeaAdded {
  id: string;
  title: string;
  added: number;
}

export interface IdeaChooserProps {
  workspaceId: string;
  /** The highlights to add. */
  annotationIds: string[];
  anchor: DOMRect | Element;
  onClose(): void;
}

/** `org.key.ideas.promote`: promoting highlights to ideas, for the readers and the Highlights view. */
export interface IdeasPromote {
  /** A new idea quoting the highlights; announces it. */
  promote(workspaceId: string, annotationIds: string[]): Promise<IdeaAdded>;
  /** The idea menu: New Idea from the highlights, then the ideas (with a filter) to add them to. */
  IdeaChooser: ComponentType<IdeaChooserProps>;
  /** Which of a source's highlights are promoted, and to which idea. */
  promoted(workspaceId: string, sourceId: string): Promise<PromotedMark[]>;
  /** Called when an idea is made or gains highlights; returns the function that stops it. */
  onChange(listener: () => void): () => void;
}
