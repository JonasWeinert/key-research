// A file from a linked folder in its own pane. Markdown opens in the note editor and saves
// back to the file (refusing to overwrite a version changed in another app); other text
// shows as it is; everything else gets a Quick Look preview and "Open in default app".
// The file is re-read when the folder watcher reports a change made elsewhere.
import { isDocumentFile, openDocumentFile } from "./office/open";
import { useEffect, useMemo, useState } from "react";
import { Icon } from "./icons";
import { bridge, type Invoke } from "./library-api";
import LinkedFrom from "./LinkedFrom";
import { fileShowsAs, formatSize, linkedFile, linkedFolders, openLinkedFile, type LinkedFile } from "./linked-files";
import { fileCommands, registerFileCommands } from "./files/command-shim";
import OpenIn from "./files/OpenIn";
import ConnectedTextFile from "./files/ConnectedTextFile";
import "./linked-folders.css";

/** Excel, PowerPoint and other office files: Key has no editor for them (documents open in its DOCX editor). */
const OFFICE_FILE = /\.(xlsx?|xlsm|pptx?|ods|odp|pages|numbers)$/i;

export default function LinkedFileView({ invoke, workspaceId, fileId }: { invoke: Invoke; workspaceId: string; fileId: string }) {
  const [file, setFile] = useState<LinkedFile | null>();
  const [preview, setPreview] = useState<string | null>(null);
  const [folderName, setFolderName] = useState("");
  const [binary, setBinary] = useState(false);
  const load = async () => {
    const found = await linkedFile(invoke, workspaceId, fileId).catch(() => null);
    setFile(found);
    if (found) void linkedFolders(invoke, workspaceId).then((all) => setFolderName(all.find((f) => f.id === found.folderId)?.name ?? ""), () => {});
  };
  useEffect(() => {
    setBinary(false);
    void load();
    void invoke("store_linked_priority", { id: fileId }, workspaceId).catch(() => {});
    return bridge().on("linked-folders-changed", (value) => {
      if ((value as { workspaceId?: string })?.workspaceId === workspaceId) void load();
    });
  }, [invoke, workspaceId, fileId]);

  useEffect(() => {
    setPreview(null);
    if (!file || file.missing) return;
    const shows = fileShowsAs(file);
    if (!binary && (shows === "markdown" || shows === "text" || shows === "other")) return;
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
    openDefault: () => bridge().openPath(file.absPath), reveal: () => bridge().revealPath(file.absPath),
  } : {}), [file?.absPath, file?.missing]);
  useEffect(() => registerFileCommands(commands), [commands]);
  if (file === null) return <p className="kx-note-page-error">This file is no longer in its linked folder.</p>;
  if (!file) return <div className="kx-note-page" aria-busy="true" />;
  const shows = fileShowsAs(file);
  const dir = file.path.includes("/") ? file.path.slice(0, file.path.lastIndexOf("/")) : "";
  return (
    <article className="kx-note-page kx-linked-file" data-kind={shows}>
      <div className="kx-note-page-inner">
        <header className="kx-note-page-head">
          <span className="kx-note-source" title={file.absPath}>
            <Icon name="folder" size={12} />
            {folderName || "Linked folder"}
            {dir && <strong>/ {dir}</strong>}
          </span>
          <span className="kx-spacer" />
          {!file.missing && <OpenIn path={file.absPath} />}
          <span className="kx-note-saved" aria-live="polite">
            {[formatSize(file.size), file.indexed ? "Searchable" : ""].filter(Boolean).join(" · ")}
          </span>
          <button className="kx-icon-button" title="Open in default app" aria-label="Open in default app" onClick={() => void commands.openDefault.run()}>
            <Icon name="external" size={14} />
          </button>
          <button className="kx-icon-button" title="Reveal in Finder" aria-label="Reveal in Finder" onClick={() => void commands.reveal.run()}>
            <Icon name="folder" size={14} />
          </button>
        </header>
        <h1 className="kx-linked-file-title">{file.name}</h1>
        {file.missing && <p className="kx-linked-file-banner">This file is not in its folder any more, or the folder is offline. Links to it come back when it does.</p>}
        {!binary && !file.missing && ["markdown", "text", "other"].includes(shows) && <ConnectedTextFile key={`${workspaceId}:${fileId}`} invoke={invoke} workspaceId={workspaceId} id={fileId} name={file.name} onBinary={() => setBinary(true)} />}
        {(binary || !["markdown", "text", "other"].includes(shows)) && (
          <div className="kx-linked-file-preview">
            {preview ? <img src={preview} alt="" draggable={false} /> : <Icon name={shows === "image" ? "image" : "doc"} size={40} />}
            <div className="kx-linked-file-actions">
              {shows === "pdf" && !file.missing && (
                <button onClick={() => void openLinkedFile(invoke, workspaceId, file.id, file.name)}>
                  Open in reader
                </button>
              )}
              {isDocumentFile(file.name) && !file.missing && <button onClick={() => void openDocumentFile(file.absPath, workspaceId)}>Edit in Key</button>}
              <button disabled={file.missing} onClick={() => void commands.openDefault.run()}>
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
