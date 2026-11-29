// The presentation editor's panes: each module registers itself on pptxRegistry (right side, as
// PowerPoint has them). Format Shape also answers the engine's `{kind: "pane", id: "format"}`.
import "./format-shape";
import "./format-background";
import "./selection";
import "./animation";
import "./comments";
import "./designer";
