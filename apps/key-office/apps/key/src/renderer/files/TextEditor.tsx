import { useEffect, useMemo, useRef, useState } from "react";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { openSearchPanel } from "@codemirror/search";
import { editorExtensions } from "./editor-config";
import { fileCommands, registerFileCommands } from "./command-shim";
import { applyTextChanges } from "./line-endings";
import "./files.css";

export default function TextEditor({ name, text, readOnly = false, onChange }: { name: string; text: string; readOnly?: boolean; onChange(text: string): void }) {
  const mount = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const change = useRef(onChange); change.current = onChange;
  const config = useRef(new Compartment());
  const [wrap, setWrap] = useState(false);
  const commands = useMemo(() => fileCommands({ find: () => view.current && openSearchPanel(view.current), wrap: () => setWrap((value) => !value) }), []);
  useEffect(() => registerFileCommands(commands), [commands]);
  useEffect(() => {
    if (!mount.current) return;
    let raw = text;
    const editor = new EditorView({ parent: mount.current, state: EditorState.create({ doc: text, extensions: [
      config.current.of(editorExtensions(name, text, wrap, readOnly)),
      EditorView.contentAttributes.of({ role: "textbox", "aria-multiline": "true", "aria-label": `${name} text editor` }),
      EditorView.updateListener.of((update) => { if (update.docChanged) { raw = applyTextChanges(raw, update.changes); change.current(raw); } }),
    ] }) });
    view.current = editor;
    return () => { editor.destroy(); view.current = null; };
  }, [name]); // Parent keys the editor by loaded version; typing must never reset selection/history.
  useEffect(() => {
    view.current?.dispatch({ effects: config.current.reconfigure(editorExtensions(name, text, wrap, readOnly)) });
  }, [readOnly, wrap, name]);
  return <section className="kx-file-editor">
    <div className="kx-file-toolbar" aria-label="Text editor controls">
      <span>Source</span><span className="kx-file-toolbar-spacer" />
      <button onClick={() => commands.find.run()}>Find and replace</button>
      <button aria-pressed={wrap} onClick={() => commands.wrap.run()}>Wrap lines</button>
    </div>
    <div className="kx-file-editor-mount" ref={mount} />
  </section>;
}
