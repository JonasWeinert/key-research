// Word's ribbon for the office kit's Ribbon: the tabs and contextual tabs (`tabs/`), the Quick
// Access Toolbar's choices, the strip's Comments / Editing / Share buttons, and References drawn
// again once the document is known to have Word citations.
import { useEffect, useRef, useState } from "react";
import { Icon } from "@key/office-kit/icons";
import { MenuPopover } from "@key/office-kit/ribbon/Menu";
import { item, type RibbonSpec, type TabDef } from "@key/office-kit/ribbon/model";
import { tipProps } from "@key/office-kit/ribbon/tooltip";
import { runCommand } from "@key/office-kit/ribbon/util";
import { docxRegistry, useEditorState, type EditorController } from "../state/editor";
import { activeContexts, ALL_TABS, autoSelect, visibleTabs } from "./tabs";
import { detectWordCitations, wordCitations } from "./tabs/review";

export const DEFAULT_QAT = ["file.save", "edit.undo", "edit.redo"];
const QAT_CHOICES: [string, string][] = [
  ["file.autosave", "AutoSave"], ["file.new", "New"], ["file.open", "Open"], ["file.save", "Save"], ["file.print", "Print"], ["edit.undo", "Undo"],
  ["edit.redo", "Redo"], ["edit.repeat", "Repeat"], ["review.spelling", "Spelling & Grammar"], ["review.readAloud", "Read Aloud"],
  ["table.draw", "Draw Table"], ["view.readMode", "Read Mode"], ["file.exportPdf", "Export PDF"],
];

function StripEnd({ editor }: { editor: EditorController }) {
  const track = useEditorState((s) => !!s.commands["review.trackChanges"]?.checked);
  const commentsOn = useEditorState((s) => s.panes.includes("comments") || !!s.commands["view.commentsPane"]?.checked);
  const editingRef = useRef<HTMLButtonElement>(null);
  const [editingOpen, setEditingOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className={`kr-strip-btn${commentsOn ? " is-on" : ""}`}
        aria-pressed={commentsOn}
        onMouseDown={(e) => e.preventDefault()}
        {...tipProps({ title: "Comments", body: "Show the comments in this document." })}
        onClick={() => void runCommand(editor, "view.commentsPane", {})}
      >
        <Icon name="comment" size={16} />
        <span>Comments</span>
      </button>
      <button
        ref={editingRef}
        type="button"
        className={`kr-strip-btn${track ? " is-reviewing" : ""}`}
        aria-haspopup="menu"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setEditingOpen(true)}
      >
        <Icon name={track ? "reviewing" : "editing"} size={16} />
        <span>{track ? "Reviewing" : "Editing"}</span>
        <Icon name="chevronDown" size={9} />
      </button>
      {editingOpen && (
        <MenuPopover
          anchor={editingRef.current}
          onClose={() => setEditingOpen(false)}
          spec={[
            item("review.trackChanges", "Editing", { value: false }, { icon: "editing", tip: "Edit the document directly", checked: () => !track }),
            item("review.trackChanges", "Reviewing", { value: true }, { icon: "reviewing", tip: "Edits become suggestions", checked: () => track }),
          ]}
        />
      )}
      {/* A host with Share in its own chrome (Key's tab strip) has no Share here. */}
      {!editor.host.shareInChrome && (
        <button
          type="button"
          className="kr-strip-btn is-primary"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void runCommand(editor, "ui.backstage", { open: true, page: "export" })}
        >
          <Icon name="share" size={15} />
          <span>Share</span>
        </button>
      )}
    </>
  );
}

/** References shows Word's own citation group only in documents that use Word citations. */
function useTabVersion(editor: EditorController, current: TabDef): number {
  const [, bump] = useState(0);
  useEffect(() => {
    if (current.name !== "References") return;
    let timer: number | undefined;
    let live = true;
    const check = () =>
      void detectWordCitations(editor).then((v) => {
        if (live && v !== wordCitations.get(editor)) {
          wordCitations.set(editor, v);
          bump((n) => n + 1);
        }
      });
    check();
    const off = editor.onPatch((p) => {
      if (p.rev === undefined) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(check, 800);
    });
    return () => {
      live = false;
      off();
      window.clearTimeout(timer);
    };
  }, [current, editor]);
  return wordCitations.get(editor) ? 1 : 0;
}

export const docxRibbon: RibbonSpec = {
  allTabs: ALL_TABS,
  activeContexts,
  visibleTabs,
  autoSelect,
  tabsKey: (s) => String(s.commands["developer.designMode"] !== undefined),
  leading: ["Outlining"],
  defaultTab: "Home",
  qat: { defaults: DEFAULT_QAT, choices: QAT_CHOICES },
  StripEnd,
  useTabVersion,
};
docxRegistry.ribbon = docxRibbon;
