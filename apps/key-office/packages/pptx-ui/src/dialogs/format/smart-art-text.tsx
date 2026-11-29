// SmartArt Design › Create Graphic › Text Pane and Set Text… (`smartArtText`, also
// `smartArt.nodes` / `smartArt.setNodes` run without nodes): the selected diagram's text, one
// node per line, a leading tab (Tab key) per level down. OK sends `smartArt.setNodes {lines}`.
import { useEffect, useRef, useState } from "react";
import { query } from "@key/office-kit/dialogs/engine";
import { Note, Sheet } from "@key/office-kit/dialogs/Sheet";
import type { DialogComponent } from "@key/office-kit/state/editor";
import { registerDialog } from "../../state/controller";
import { arrOf, num, obj, str } from "./params";

/** `smartArt.nodes`'s answer as lines: each node's text after a tab per level. */
export function nodeLines(v: unknown): string[] {
  return arrOf(obj(v).nodes).map((n) => `${"\t".repeat(Math.max(0, num(obj(n).level) ?? 0))}${str(obj(n).text) ?? ""}`);
}
/** The lines typed, blank ones dropped. */
export const typedLines = (text: string): string[] => text.split(/\r?\n/).filter((l) => l.trim());

const SmartArtTextDialog: DialogComponent = ({ editor, close }) => {
  const [text, setText] = useState("");
  const [id, setId] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    query(editor, "smartArt.nodes", {}).then(
      (v) => {
        setId(num(obj(v).id) ?? null);
        setText(nodeLines(v).join("\n"));
        setLoaded(true);
      },
      // Nothing (or no diagram) selected: the note says so.
      () => setLoaded(true),
    );
  }, [editor]);
  return (
    <Sheet
      title="SmartArt Text"
      width={460}
      close={close}
      name="smartArtText"
      okDisabled={id === null || !typedLines(text).length}
      onOk={async () => {
        await editor.run("smartArt.setNodes", { id: id ?? undefined, lines: typedLines(text) });
        close();
      }}
    >
      <textarea
        ref={area}
        className="kdx-textarea kpx-fmt-gap"
        aria-label="Diagram text"
        rows={9}
        style={{ width: "100%", boxSizing: "border-box", tabSize: 4 }}
        value={text}
        disabled={!loaded || id === null}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          // Tab demotes the line (a tab at its start), ⇧Tab promotes it.
          if (e.key !== "Tab") return;
          e.preventDefault();
          const el = e.currentTarget;
          const start = text.lastIndexOf("\n", el.selectionStart - 1) + 1;
          const next = e.shiftKey ? (text[start] === "\t" ? text.slice(0, start) + text.slice(start + 1) : text) : text.slice(0, start) + "\t" + text.slice(start);
          const shift = next.length - text.length;
          const caret = el.selectionStart + shift;
          setText(next);
          requestAnimationFrame(() => area.current?.setSelectionRange(caret, caret));
        }}
      />
      <Note>{id === null && loaded ? "Select a SmartArt graphic first." : "One shape per line. Tab moves a line down a level, Shift+Tab up."}</Note>
    </Sheet>
  );
};

registerDialog("smartArtText", SmartArtTextDialog);
