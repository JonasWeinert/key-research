// PowerPoint's ribbon for the office kit's Ribbon: its tabs and contextual tabs, the Quick
// Access Toolbar's choices, and the strip's Comments, Present and Share buttons.
import { useRef, useState } from "react";
import { Icon } from "@key/office-kit/icons";
import { MenuPopover } from "@key/office-kit/ribbon/Menu";
import { item, type RibbonSpec } from "@key/office-kit/ribbon/model";
import { tipProps } from "@key/office-kit/ribbon/tooltip";
import { runCommand } from "@key/office-kit/ribbon/util";
import { useEditorState, type EditorController } from "@key/office-kit/state/editor";
import { pptxRegistry } from "../state/controller";
import "./galleries";
import { activeContexts, ALL_TABS, autoSelect, visibleTabs } from "./tabs";

export const DEFAULT_QAT = ["file.save", "edit.undo", "edit.redo", "show.fromStart"];
const QAT_CHOICES: [string, string][] = [
  ["file.new", "New"], ["file.open", "Open"], ["file.save", "Save"], ["edit.undo", "Undo"], ["edit.redo", "Redo"],
  ["show.fromStart", "Start from Beginning"], ["show.fromCurrent", "From Current Slide"], ["slide.new", "New Slide"],
  ["review.spelling", "Spelling"], ["insert.picture", "Pictures"], ["shape.insert", "Shapes"], ["file.export", "Export"],
];

function StripEnd({ editor }: { editor: EditorController }) {
  const commentsOn = useEditorState((s) => s.panes.includes("comments"));
  const present = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className={`kr-strip-btn${commentsOn ? " is-on" : ""}`}
        aria-pressed={commentsOn}
        onMouseDown={(e) => e.preventDefault()}
        {...tipProps({ title: "Comments", body: "Show the comments in this presentation." })}
        onClick={() => void runCommand(editor, "ui.pane", { id: "comments" })}
      >
        <Icon name="comment" size={16} />
        <span>Comments</span>
      </button>
      <span className="kr-strip-split">
        <button type="button" className="kr-strip-btn" onMouseDown={(e) => e.preventDefault()} {...tipProps({ title: "Present", body: "Start the slide show from the current slide." })} onClick={() => void runCommand(editor, "show.fromCurrent")}>
          <Icon name="slideShow" size={16} />
          <span>Present</span>
        </button>
        <button ref={present} type="button" className="kr-strip-btn kr-strip-more" aria-label="Present options" aria-haspopup="menu" onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen(true)}>
          <Icon name="chevronDown" size={9} />
        </button>
      </span>
      {open && (
        <MenuPopover
          anchor={present.current}
          onClose={() => setOpen(false)}
          spec={[item("show.fromStart", "From Beginning", undefined, { icon: "slideShow" }), item("show.fromCurrent", "From Current Slide", undefined, { icon: "slideShowCurrent" }), item("show.setup", "Set Up Slide Show…", undefined, { icon: "setUpShow" })]}
        />
      )}
      {/* A host with Share in its own chrome (Key's tab strip) has no Share here. */}
      {!editor.host.shareInChrome && (
        <button type="button" className="kr-strip-btn is-primary" onMouseDown={(e) => e.preventDefault()} onClick={() => void runCommand(editor, "ui.backstage", { open: true, page: "export" })}>
          <Icon name="share" size={15} />
          <span>Share</span>
        </button>
      )}
    </>
  );
}

export const pptxRibbon: RibbonSpec = {
  allTabs: ALL_TABS,
  activeContexts,
  visibleTabs,
  autoSelect,
  defaultTab: "Home",
  storage: "key-pptx",
  // Decks have no backstage: files are the host app's.
  fileTab: false,
  // DeckCraft keeps no customized ribbon: the layout is the UI's.
  engineLayout: false,
  qat: { defaults: DEFAULT_QAT, choices: QAT_CHOICES },
  StripEnd,
};
pptxRegistry.ribbon = pptxRibbon;
