import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import "./actions";
import { FileController, type FileState } from "./file-controller";
import { INSERTABLE, setOpenTextFile } from "./insert-targets";
import { fileCommands } from "./commands";
import { registerSurfaceCommands } from "../../../apps/key-office/apps/key/src/renderer/commands/surface-commands";
import DelimitedTable from "./DelimitedTable";
import TextEditor from "./TextEditor";
import { RunButtons, useFileRunner } from "./RunControl";
import { FileBanner } from "./FileBanner";
import { Toolbar } from "@key/design-system";
import { lazyComponent } from "../../../apps/key-office/apps/key/src/renderer/lazy";
const TerminalPane = lazyComponent(() => import("./TerminalPane").then(m => m.default));
import type { RunResult } from "./run-controller";

export default function ConnectedTextFile({ workspaceId, id, name, onBinary, formatted }: { workspaceId: string; id: string; name: string; onBinary(): void; formatted?(text: string, onChange: (text: string) => void, readOnly: boolean): ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<FileState>();
  const controller = useMemo(() => new FileController(workspaceId, id, setState), [workspaceId, id]);
  const [run, setRun] = useState<RunResult>();
  const runRef = useRef<RunResult | undefined>(undefined);
  const closeRun = () => { const previous = runRef.current; runRef.current = undefined; setRun(undefined); if (previous) void libraryAction("library.terminal.close", { workspaceId, session: previous.session }).catch(() => {}); };
  const showRun = (next: RunResult) => { closeRun(); runRef.current = next; setRun(next); };
  useEffect(() => { setRun(undefined); return () => { const previous = runRef.current; runRef.current = undefined; if (previous) void libraryAction("library.terminal.close", { workspaceId, session: previous.session }).catch(() => {}); }; }, [workspaceId, id]);
  const runner = useFileRunner(workspaceId, id, () => controller.flush(), showRun);
  const runnerRef = useRef(runner); runnerRef.current = runner;
  const commands = useMemo(() => fileCommands({ reload: () => controller.reload(), run: () => runnerRef.current.run() }).map(command => ({ ...command, enabled: () => command.id !== "files.run" || (!!runnerRef.current.environment && !!runnerRef.current.plan?.supported && !runnerRef.current.running) })), [controller]);
  useEffect(() => root.current ? registerSurfaceCommands("files", root.current, commands) : undefined, [commands]);
  const [view, setView] = useState<"source" | "table" | "formatted">("source");
  const delimiter = /\.csv$/i.test(name) ? "csv" : /\.tsv$/i.test(name) ? "tsv" : undefined;
  const [previous, setPrevious] = useState<number[]>([]);
  useEffect(() => {
    controller.activate();
    void controller.load();
    const off = bridge().on("linked-folders-changed", (event) => {
      if ((event as { workspaceId?: string })?.workspaceId === workspaceId) void controller.diskChanged();
    });
    return () => { off(); controller.dispose(); };
  }, [controller, workspaceId]);
  // A .tex or Markdown file is a place for outputs (`documents.insertTargets`) while it is open.
  useEffect(() => {
    if (!INSERTABLE.test(name)) return;
    let gone = false;
    void libraryAction("library.file.get", { workspaceId, id }).then((file) => {
      const absPath = (file as { absPath?: string } | null)?.absPath;
      if (gone || !absPath) return;
      setOpenTextFile(id, {
        name,
        absPath,
        flush: () => controller.flush().catch(() => { if (controller.state.dirty || controller.state.conflict) throw Error(`${name} has changes that are not saved yet: save or reload it first`); }),
        reload: () => controller.diskChanged(),
      });
    }).catch(() => {});
    return () => { gone = true; setOpenTextFile(id, null); };
  }, [controller, workspaceId, id, name]);
  useEffect(() => { if (state?.error && /binary|valid UTF|Incomplete text BOM/.test(state.error)) onBinary(); }, [state?.error]);
  const doc = state?.document;
  // One toolbar row: the view switch and Run on the left, the editor's own tools on the right.
  const views = doc && (delimiter || (formatted && doc.editable)) ? <span role="group" aria-label="File view" className="kx-file-views">
    <button aria-pressed={view === "source"} disabled={state.dirty || state.saving} onClick={() => setView("source")}>Source</button>
    {delimiter && <button aria-pressed={view === "table"} disabled={state.dirty || state.saving} onClick={() => setView("table")}>Table</button>}
    {formatted && doc.editable && <button aria-pressed={view === "formatted"} disabled={state.dirty || state.saving} onClick={() => setView("formatted")}>Formatted</button>}
  </span> : null;
  const controls = (views || runner.plan?.supported) ? <>{views}<RunButtons runner={runner} /></> : null;
  return <div ref={root} className="kx-connected-text">
    {state?.error && <FileBanner action={state.conflict && <button onClick={() => void controller.reload()}>Reload from disk</button>}>{state.error}</FileBanner>}
    {runner.error && <FileBanner>{runner.error}</FileBanner>}
    {doc && <>
      {view === "source" || !(view === "table" ? delimiter : formatted)
        ? <TextEditor key={state.version} name={name} text={doc.text} readOnly={!doc.editable || state.conflict} onChange={(text) => void controller.save(text)} leading={controls} />
        : <section className="kx-file-alt">
          <Toolbar className="kx-file-toolbar" aria-label="File view controls" leading={controls} />
          <div className="kx-file-alt-body">
            {view === "table" && delimiter ? <DelimitedTable workspaceId={workspaceId} id={id} delimiter={delimiter} version={doc.revision.hash ?? doc.revision.modified} /> : formatted && <div key={state.version} className="kx-file-formatted">{formatted(doc.text, (text) => void controller.save(text), state.conflict)}</div>}
          </div>
        </section>}
      <div className="kx-file-status" role="status">
        <span>{!doc.editable ? doc.complete ? "Read-only file" : "Large file · read-only window" : state.saving ? "Saving…" : state.dirty ? "Unsaved changes" : "Saved to disk"} · {doc.encoding.toUpperCase()}</span>
        {!doc.complete && <nav className="kx-file-paging" aria-label="File windows">
          <button disabled={!previous.length} onClick={() => { const offsets = [...previous]; const offset = offsets.pop()!; setPrevious(offsets); void controller.load(offset); }}>Previous window</button>
          <span>Bytes {doc.offset.toLocaleString()}–{doc.nextOffset.toLocaleString()} of {doc.revision.size.toLocaleString()}</span>
          <button disabled={doc.nextOffset >= doc.revision.size} onClick={() => { setPrevious([...previous, doc.offset]); void controller.load(doc.nextOffset); }}>Next window</button>
        </nav>}
      </div>
    </>}
    {run && <TerminalPane key={run.session} workspaceId={workspaceId} session={run.session} ownsSession={false} title={`Run ${name} · ${run.plan.environment.title}`} onClose={closeRun} />}
  </div>;
}
