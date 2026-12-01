// Connected text edits through the Rust revision-checked file operations. Large text uses
// read-only windows. Binary content gets Quick Look and Open in controls.
// The file is re-read when the folder watcher reports a change made elsewhere.
import { isDocumentFile, openDocumentFile } from "./others";
import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { bridge, type Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import LinkedFrom from "../../../apps/key-office/apps/key/src/renderer/LinkedFrom";
import "./actions";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { fileShowsAs, formatSize, linkedFile, linkedFolders, openLinkedFile, type LinkedFile } from "./linked-files";
import { fileCommands } from "./commands";
import { registerSurfaceCommands } from "../../../apps/key-office/apps/key/src/renderer/commands/surface-commands";
import { openFolderTerminal } from "./folder-terminal";
import OpenIn from "./OpenIn";
import MarkdownFileEditor from "./MarkdownFileEditor";
import ConnectedTextFile from "./ConnectedTextFile";
import "./linked-folders.css";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";

/** Excel, PowerPoint and other office files: Key has no editor for them (documents open in its DOCX editor). */
const OFFICE_FILE = /\.(xlsx?|xlsm|pptx?|ods|odp|pages|numbers)$/i;

export default function LinkedFileView({ invoke, workspaceId, fileId }: { invoke: Invoke; workspaceId: string; fileId: string }) {
  const root = useRef<HTMLElement>(null);
  const [file, setFile] = useState<LinkedFile | null>();
  const [preview, setPreview] = useState<string | null>(null);
  const [folderName, setFolderName] = useState("");
  const [binary, setBinary] = useState(false);
  useEffect(() => {
    let active = true, generation = 0;
    const load = async () => {
      const current = ++generation;
      const found = await linkedFile(workspaceId, fileId).catch(() => null);
      if (!active || current !== generation) return;
      setFile(found);
      if (found) void linkedFolders(workspaceId).then((all) => { if (active && current === generation) setFolderName(all.find((f) => f.id === found.folderId)?.name ?? ""); }, () => {});
    };
    setFile(undefined);
    setBinary(false);
    void load();
    void libraryAction("library.file.prioritize", { workspaceId, id: fileId }).catch(() => {});
    const off = bridge().on("linked-folders-changed", (value) => {
      if ((value as { workspaceId?: string })?.workspaceId === workspaceId) void load();
    });
    return () => { active = false; off(); };
  }, [invoke, workspaceId, fileId]);
  useEffect(() => { setBinary(false); }, [file?.mtime]);

  useEffect(() => {
    setPreview(null);
    if (!file || file.missing) return;
    if (!binary) return;
    let current = true;
    void bridge()
      .thumbnail(file.absPath, 800)
      .then((url) => current && setPreview(url))
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [file?.absPath, file?.mtime, file?.missing, binary]);

  const commands = useMemo(() => fileCommands(file && !file.missing ? {
    openDefault: () => shellUi.openPath(file.absPath), reveal: () => shellUi.revealPath(file.absPath),
    terminal: () => openFolderTerminal(workspaceId, file.folderId, file.path.includes("/") ? file.path.slice(0, file.path.lastIndexOf("/")) : "", `Terminal · ${file.name}`),
  } : {}), [workspaceId, file?.absPath, file?.missing, file?.folderId, file?.path]);
  useEffect(() => root.current ? registerSurfaceCommands("files", root.current, commands) : undefined, [commands]);
  if (file === null) return <p className="kx-note-page-error">This file is no longer in its linked folder.</p>;
  if (!file) return <div className="kx-note-page" aria-busy="true" />;
  const shows = fileShowsAs(file);
  const dir = file.path.includes("/") ? file.path.slice(0, file.path.lastIndexOf("/")) : "";
  return (
    <article ref={root} className="kx-note-page kx-linked-file" data-kind={shows}>
      <div className="kx-note-page-inner">
        <header className="kx-note-page-head">
          <span className="kx-note-source" title={file.absPath}>
            <Icon name="folder" size={12} />
            {folderName || "Linked folder"}
            {dir && <strong>/ {dir}</strong>}
          </span>
          <span className="kx-spacer" />
          {!file.missing && <button data-command-id="files.terminal" className="kx-icon-button" onClick={() => void commands.find(c => c.id === "files.terminal")?.run()} title="Open terminal here">Terminal</button>}
          {!file.missing && <OpenIn path={file.absPath} />}
          <span className="kx-note-saved" aria-live="polite">
            {[formatSize(file.size), file.indexed ? "Searchable" : ""].filter(Boolean).join(" · ")}
          </span>
          <button className="kx-icon-button" title="Open in default app" aria-label="Open in default app" onClick={() => void commands.find(c => c.id === "files.openDefault")?.run()}>
            <Icon name="external" size={14} />
          </button>
          <button className="kx-icon-button" title="Reveal in Finder" aria-label="Reveal in Finder" onClick={() => void commands.find(c => c.id === "files.reveal")?.run()}>
            <Icon name="folder" size={14} />
          </button>
        </header>
        <h1 className="kx-linked-file-title">{file.name}</h1>
        {file.missing && <p className="kx-linked-file-banner">This file is not in its folder any more, or the folder is offline. Links to it come back when it does.</p>}
        {!binary && !file.missing && <ConnectedTextFile key={`${workspaceId}:${fileId}`} workspaceId={workspaceId} id={fileId} name={file.name} formatted={/\.(md|markdown|mdown)$/i.test(file.name) ? (text, onChange, readOnly) => <MarkdownFileEditor invoke={invoke} workspaceId={workspaceId} text={text} onChange={onChange} readOnly={readOnly} /> : undefined} onBinary={() => setBinary(true)} />}
        {binary && (
          <div className="kx-linked-file-preview">
            {preview ? <img src={preview} alt="" draggable={false} /> : <Icon name={shows === "image" ? "image" : "doc"} size={40} />}
            <div className="kx-linked-file-actions">
              {shows === "pdf" && !file.missing && (
                <button onClick={() => void openLinkedFile(invoke, workspaceId, file.id, file.name)}>
                  Open in reader
                </button>
              )}
              {isDocumentFile(file.name) && !file.missing && <button onClick={() => void openDocumentFile(file.absPath, workspaceId)}>Edit in Key</button>}
              <button disabled={file.missing} onClick={() => void commands.find(c => c.id === "files.openDefault")?.run()}>
                Open in default app
              </button>
            </div>
            <p className="kx-linked-file-note">
              {OFFICE_FILE.test(file.name) ? "Key can't edit this yet. It opens in its default app. " : ""}
              {isDocumentFile(file.name) ? "Documents and presentations open in Key's editors and save back to this file." : "Files in linked folders stay where they are. Text files can be edited in Key."}
            </p>
          </div>
        )}
        <LinkedFrom invoke={invoke} workspaceId={workspaceId} item={{ kind: "file", id: file.id }} />
      </div>
    </article>
  );
}
