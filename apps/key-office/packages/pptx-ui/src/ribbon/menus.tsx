// The slide's context menu (the canvas opens it on a right click): what PowerPoint offers over a
// shape, over text, and over the empty slide; over a marked word, its corrections first.
import { MenuPopover } from "@key/office-kit/ribbon/Menu";
import { item, sep, sub, type MenuItem } from "@key/office-kit/ribbon/model";
import { useEditorState } from "@key/office-kit/state/editor";
import { attachProofing, useProofMenu } from "../proofing";
import type { PptxController } from "../state/controller";
import { LAYOUTS } from "./galleries";
import { arrangeMenu } from "./tabs/home";

function menuFor(editor: PptxController): MenuItem[] {
  const s = editor.state;
  const hasShape = !!(s.selection.handles?.length || s.format.extra?.shape);
  const link = s.contextMenu?.hover?.kind === "link" ? s.contextMenu.hover.href : undefined;
  const clipboard: MenuItem[] = [item("edit.cut", "Cut", undefined, { icon: "cut" }), item("edit.copy", "Copy", undefined, { icon: "copy" }), item("edit.paste", "Paste", undefined, { icon: "paste" })];
  if (link)
    return [...clipboard, sep, { cmd: "ui.openLink", label: "Open Link", icon: "link", action: (e) => e.host.openLink?.(link) }, item("insert.hyperlink", "Edit Link…", undefined, { icon: "link" })];
  // In the speaker notes: text only (PowerPoint's notes menu).
  if ((s.selection as { editing?: { notes?: boolean } }).editing?.notes)
    return [
      ...clipboard,
      sep,
      item("format.fontDialog", "Font…", undefined, { icon: "font" }),
      item("format.paragraphDialog", "Paragraph…", undefined, { icon: "pilcrow" }),
      item("insert.hyperlink", "Link…", undefined, { icon: "link" }),
      sep,
      item("text.selectAll", "Select All", undefined, { icon: "selectAll" }),
    ];
  if (hasShape)
    return [
      ...clipboard,
      sep,
      item("text.edit", "Edit Text", undefined, { icon: "textBox" }),
      item("shape.editPoints", "Edit Points", undefined, { icon: "editShape" }),
      sep,
      ...(arrangeMenu.filter((m) => m.kind === "submenu") as MenuItem[]),
      sub("Bring to Front", [item("arrange.bringToFront", "Bring to Front"), item("arrange.bringForward", "Bring Forward")], { icon: "bringForward" }),
      sub("Send to Back", [item("arrange.sendToBack", "Send to Back"), item("arrange.sendBackward", "Send Backward")], { icon: "sendBackward" }),
      sep,
      item("insert.hyperlink", "Link…", undefined, { icon: "link" }),
      item("shape.altText", "Edit Alt Text…", undefined, { icon: "altText" }),
      item("shape.sizePosition", "Size and Position…", undefined, { icon: "size" }),
      item("ui.pane", "Format Shape…", { id: "formatShape" }, { icon: "formatShapePane" }),
      sep,
      item("comment.add", "New Comment", undefined, { icon: "newComment" }),
    ];
  return [
    ...clipboard,
    sep,
    sub("Layout", LAYOUTS.map((l) => item("slide.layout", l.label, { layout: l.kind })), { icon: "slideLayout" }),
    item("slide.reset", "Reset Slide", undefined, { icon: "resetSlide" }),
    sep,
    item("view.ruler", "Ruler", undefined, { icon: "ruler", checked: (st) => st.view.rulers }),
    item("view.gridlines", "Grid and Guides", undefined, { icon: "gridlines", checked: (st) => st.view.gridlines }),
    sep,
    item("design.background", "Format Background…", { id: "formatBackground" }, { cmd: "ui.pane", icon: "formatBackground" }),
    item("comment.add", "New Comment", undefined, { icon: "newComment" }),
  ];
}

export function SlideMenus({ editor }: { editor: PptxController }) {
  attachProofing(editor);
  const request = useEditorState((s) => s.contextMenu);
  const proof = useProofMenu(editor, request);
  if (!request) return null;
  return <MenuPopover anchor={{ x: request.clientX, y: request.clientY }} spec={[...proof, ...menuFor(editor)]} onClose={() => editor.closeContextMenu()} label="Slide" />;
}
