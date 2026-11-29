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
export { PaneColumn, paneSide } from "./column";
export { flushCommentDrafts } from "./comments";
export { requestNavSearch } from "./navigation";
