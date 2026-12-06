// org.key.agent's seams for other plugins' UI (type-only imports for them).
import type { ComponentType } from "react";

/** `org.key.agent.reader`: the agent as a tab of a reader's side panel (a library PDF's, a saved
 *  web page's), beside Details and References. It sees the source the reader shows. */
export const AGENT_READER = "org.key.agent.reader";
export type ReaderAgentProps = {
  workspaceId: string;
  /** The reader the panel is docked beside. */
  readerId: string;
  kind: "pdf" | "webpage";
  /** The source it shows, or the PDF's hash to find it by. */
  sourceId?: string | null;
  documentHash?: string | null;
};
export interface AgentReader {
  ReaderAgent: ComponentType<ReaderAgentProps>;
}
