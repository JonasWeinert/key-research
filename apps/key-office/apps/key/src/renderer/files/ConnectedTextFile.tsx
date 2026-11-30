import { useEffect, useMemo, useState } from "react";
import { bridge, type Invoke } from "../library-api";
import { FileController, type FileState } from "./file-controller";
import { fileCommands, registerFileCommands } from "./command-shim";
import DelimitedTable from "./DelimitedTable";
import TextEditor from "./TextEditor";

export default function ConnectedTextFile({ invoke, workspaceId, id, name, onBinary }: { invoke: Invoke; workspaceId: string; id: string; name: string; onBinary(): void }) {
  const [state, setState] = useState<FileState>();
  const controller = useMemo(() => new FileController(invoke, workspaceId, id, setState), [invoke, workspaceId, id]);
  const commands = useMemo(() => fileCommands({ reload: () => controller.reload() }), [controller]);
  useEffect(() => registerFileCommands(commands), [commands]);
  const [table, setTable] = useState(false);
  const delimiter = /\.csv$/i.test(name) ? "csv" : /\.tsv$/i.test(name) ? "tsv" : undefined;
  const [previous, setPrevious] = useState<number[]>([]);
  useEffect(() => {
    void controller.load();
    const off = bridge().on("linked-folders-changed", (event) => {
      if ((event as { workspaceId?: string })?.workspaceId === workspaceId) void controller.diskChanged();
    });
    return () => { off(); controller.dispose(); };
  }, [controller, workspaceId]);
  useEffect(() => { if (state?.error && /binary|valid UTF|Incomplete text BOM/.test(state.error)) onBinary(); }, [state?.error]);
  const doc = state?.document;
  return <div className="kx-connected-text">
    {state?.error && <p role="alert" className="kx-file-error">{state.error} {state.conflict && <button onClick={() => void commands.reload.run()}>Reload from disk</button>}</p>}
    {doc && <>
      {delimiter && <div className="kx-file-toolbar" aria-label="File view"><button aria-pressed={!table} onClick={() => setTable(false)}>Source</button><button aria-pressed={table} disabled={state.dirty || state.saving} onClick={() => setTable(true)}>Table</button></div>}
      {table && delimiter ? <DelimitedTable invoke={invoke} workspaceId={workspaceId} id={id} delimiter={delimiter} version={doc.revision.hash ?? doc.revision.modified} /> : <TextEditor key={state.version} name={name} text={doc.text} readOnly={!doc.editable || state.conflict} onChange={(text) => void controller.save(text)} />}
      <div className="kx-file-status" role="status">{!doc.editable ? "Large file · read-only window" : state.saving ? "Saving…" : state.dirty ? "Unsaved changes" : "Saved to disk"} · {doc.encoding.toUpperCase()}</div>
      {!doc.editable && <nav className="kx-file-paging" aria-label="File windows">
        <button disabled={!previous.length} onClick={() => { const offsets = [...previous]; const offset = offsets.pop()!; setPrevious(offsets); void controller.load(offset); }}>Previous window</button>
        <span>Bytes {doc.offset.toLocaleString()}–{doc.nextOffset.toLocaleString()} of {doc.revision.size.toLocaleString()}</span>
        <button disabled={doc.nextOffset >= doc.revision.size} onClick={() => { setPrevious([...previous, doc.offset]); void controller.load(doc.nextOffset); }}>Next window</button>
      </nav>}
    </>}
  </div>;
}
