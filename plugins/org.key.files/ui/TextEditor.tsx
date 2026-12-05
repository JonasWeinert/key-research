import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { openSearchPanel } from "@codemirror/search";
import { editorExtensions } from "./editor-config";
import { fileCommands } from "./commands";
import { registerSurfaceCommands } from "../../../apps/key-office/apps/key/src/renderer/commands/surface-commands";
import { applyTextChanges } from "./line-endings";
import "./files.css";
import { Toolbar } from "@key/design-system";

/** `leading` replaces the "Source" label with the view's own controls (view switch, Run). */
export default function TextEditor({ name, text, readOnly = false, onChange, leading }: { name: string; text: string; readOnly?: boolean; onChange(text: string): void; leading?: ReactNode }) {
  const mount = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const change = useRef(onChange); change.current = onChange;
  const config = useRef(new Compartment());
  const [wrap, setWrap] = useState(false);
  const commands = useMemo(() => fileCommands({ find: () => view.current && openSearchPanel(view.current), wrap: () => setWrap((value) => !value) }), []);
  useEffect(() => mount.current ? registerSurfaceCommands("files", mount.current.closest("section")!, commands) : undefined, [commands]);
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
    <Toolbar className="kx-file-toolbar" aria-label="Text editor controls" leading={leading !== undefined ? leading : <span>Source</span>} trailing={<>
      <button data-command-id="files.find" onClick={() => commands.find(c => c.id === "files.find")?.run()}>Find and replace</button>
      <button data-command-id="files.wrap" aria-pressed={wrap} onClick={() => commands.find(c => c.id === "files.wrap")?.run()}>Wrap lines</button>
    </>} />
    <div className="kx-file-editor-mount" ref={mount} />
  </section>;
}
