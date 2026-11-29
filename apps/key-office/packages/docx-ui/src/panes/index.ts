// Panes: each pane module registers itself; PaneColumn draws the open panes of one side.
import "./navigation";
import "./comments";
import "./review";
import "./styles";
import "./a11y";
import "./restrict";
import "./proofing";
import "./format-shape";
import "./smart-art-text";
import { paneSide as kitPaneSide } from "@key/office-kit/panes/column";
import { docxRegistry } from "../state/editor";
import { ReadAloudPlayer } from "./read-aloud";

export { PaneColumn } from "@key/office-kit/panes/column";
/** Where a pane sits: the user's choice, else its default. */
export const paneSide = (id: string) => kitPaneSide(id, docxRegistry.paneFor(id));

// The Read Aloud player sits at the top of the right pane column.
docxRegistry.columnAccessory = ReadAloudPlayer;
export { flushCommentDrafts } from "./comments";
export { requestNavSearch } from "./navigation";
