// The Add sheet: every way into the library in one place. On top, identifiers typed or
// pasted (add-identifiers.tsx). Under it, reference managers on the left as tiles and, on
// the right, a drop zone for files of any kind; choosing a tile turns the right side into
// that manager's panel (add-manager-panels.tsx; the tiles are contributions, most from the
// reference managers' plugins). A file dropped anywhere on the sheet goes where its kind
// belongs: PDFs and documents become sources (`importPaths`), a bibliography file opens the
// import preview (BiblioSheets), an EndNote library opens the panel that takes it.
import { Button } from "@key/design-system";
import { useRef, useState } from "react";
import { GlobalDrawer } from "../../../apps/key-office/apps/key/src/renderer/GlobalDrawer";
import { IdentifierField, type IdentifierFieldHandle } from "./add-identifiers";
import { ManagerPanel } from "./add-manager-panels";
import { useAddManagers } from "../../../apps/key-office/apps/key/src/renderer/contributions/add-managers";
import { CITATIONS_OFF, citationsExport } from "../../../apps/key-office/apps/key/src/renderer/contributions/citations";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { SheetFooter, SheetHeader } from "../../../apps/key-office/apps/key/src/renderer/sheet";
import { toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { bridge, type Bridge, type Invoke, type Source } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { libraryChanged } from "../../../apps/key-office/apps/key/src/renderer/library-nav";
import { errorText, fileName } from "../../../apps/key-office/apps/key/src/renderer/reference-managers-api";
import "../../../apps/key-office/apps/key/src/renderer/reference-library.css";
import "../../../apps/key-office/apps/key/src/renderer/add-sheet.css";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";

const BIBLIOGRAPHY = /\.(bib|bibtex|ris|enw|nbib|xml|json|csv|tsv)$/i;
const ENDNOTE_LIBRARY = /\.(enl|enlp)\/?$/i;
/** Where each dropped or chosen path belongs. */
export function routePaths(paths: string[]) {
  const out = { endnote: undefined as string | undefined, bibliography: [] as string[], documents: [] as string[] };
  for (const path of paths.filter(Boolean)) {
    if (ENDNOTE_LIBRARY.test(path)) out.endnote ??= path.replace(/\/$/, "");
    else if (BIBLIOGRAPHY.test(path)) out.bibliography.push(path);
    else out.documents.push(path);
  }
  return out;
}
const droppedLinks = (data: DataTransfer) =>
  (data.getData("text/uri-list") || data.getData("text/plain") || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^https?:\/\/\S+$/i.test(line));
const carriesFiles = (data: DataTransfer | null) => !!data && !data.types.some((t) => t.startsWith("application/x-key")) && (data.types.includes("Files") || data.types.includes("text/uri-list"));

export interface AddSheetProps {
  invoke: Invoke;
  workspaceId: string;
  collectionId?: string;
  /** The collection things are added to, for the sheet's subtitle. */
  collectionName?: string;
  /** Identifiers to start with (the library search's "Add … to library"). */
  initialText?: string;
  onClose: () => void;
  /** A source the sheet added, to show in the list. */
  onAdded: (source: Source) => void;
  /** Files were added: the list should load again. */
  onChanged: () => void;
  /** "New blank reference": an empty reference to fill in by hand. */
  onBlank: () => void;
}

export function AddSheet(props: AddSheetProps) {
  const [busy, setBusy] = useState(false);
  return (
    <GlobalDrawer onClose={props.onClose} busy={busy} presentation="sheet" label="Add to library">
      <AddSheetBody {...props} onBusy={setBusy} />
    </GlobalDrawer>
  );
}

export function AddSheetBody({ invoke, workspaceId, collectionId, collectionName, initialText, onClose, onAdded, onChanged, onBlank, onBusy }: AddSheetProps & { onBusy?: (busy: boolean) => void }) {
  const managers = useAddManagers();
  const [chosen, setManager] = useState<string>();
  // A tile whose plugin was switched off meanwhile is gone, and so is its panel.
  const current = managers.find((m) => m.data.id === chosen);
  const manager = current?.data.id;
  /** A dropped EndNote library or .bib file, for the panel it opened. */
  const [panelPath, setPanelPath] = useState<string>();
  const [dropping, setDropping] = useState(false);
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState<{ text: string; tone?: "error" }>();
  const field = useRef<IdentifierFieldHandle>(null);
  const tiles = useRef<HTMLDivElement>(null);
  const busyParts = useRef({ ids: false, panel: false, files: false });
  const setBusy = (part: keyof typeof busyParts.current, value: boolean) => {
    busyParts.current[part] = value;
    onBusy?.(Object.values(busyParts.current).some(Boolean));
  };

  const importFile = (path?: string) => {
    // Importing a library file is org.key.citations' (its import sheet).
    const sheets = citationsExport();
    if (!sheets) return setNote({ text: `Importing library files needs Citations. ${CITATIONS_OFF}.`, tone: "error" });
    onClose();
    sheets.openImport({ workspaceId, collectionId, ...(path ? { paths: [path] } : {}) });
  };

  /** Files and folders, dropped or chosen: each kind to the flow that takes it. */
  const takePaths = async (paths: string[]) => {
    const { endnote, bibliography, documents } = routePaths(paths);
    setNote(undefined);
    if (documents.length) {
      setAdding(true);
      setBusy("files", true);
      try {
        const created = await shellUi.importPaths(workspaceId, documents, collectionId);
        if (created.length) {
          libraryChanged();
          onChanged();
          const text = `Added ${created.length.toLocaleString()} ${created.length === 1 ? "source" : "sources"}`;
          // Nothing else to do here: the sheet makes way for the list.
          if (!endnote && !bibliography.length) {
            toast(text);
            return onClose();
          }
          setNote({ text: `${text}.` });
        } else setNote({ text: documents.length === 1 ? `“${fileName(documents[0])}” could not be added.` : "None of those files could be added.", tone: "error" });
      } catch (e) {
        setNote({ text: errorText(e), tone: "error" });
      } finally {
        setAdding(false);
        setBusy("files", false);
      }
    }
    // With the .bib panel open, a dropped .bib file is the one to link.
    if (!endnote && bibliography.length === 1 && current?.native.takes?.(bibliography[0], true)) return setPanelPath(bibliography[0]);
    // An EndNote library opens the panel that takes it (org.key.endnote's), when its plugin is on.
    const taker = endnote ? managers.find((m) => m.native.takes?.(endnote, m.data.id === manager)) : undefined;
    if (endnote && taker) {
      setPanelPath(endnote);
      setManager(taker.data.id);
      if (bibliography.length) setNote({ text: `Drop “${fileName(bibliography[0])}” again once the EndNote library is done.` });
      return;
    }
    if (bibliography.length) {
      if (bibliography.length > 1) toast(`Importing “${fileName(bibliography[0])}” first. Add the other ${bibliography.length === 2 ? "file" : "files"} afterwards.`);
      importFile(bibliography[0]);
    }
  };
  const takeDrop = (data: DataTransfer) => {
    const paths = [...data.files].map((file) => bridge().pathForFile(file)).filter(Boolean);
    if (paths.length) return void takePaths(paths);
    // A dragged link is an identifier like a pasted one.
    const links = droppedLinks(data);
    if (links.length) {
      field.current?.paste(links.join("\n"));
      field.current?.focus();
    }
  };
  const chooseFiles = async () => {
    const paths = await shellUi.choosePaths({ title: "Add to library", allowFolders: true });
    if (paths.length) void takePaths(paths);
  };

  const choose = (id: string | undefined) => {
    setPanelPath(undefined);
    setNote(undefined);
    setManager(id);
  };
  const back = () => {
    const from = manager;
    choose(undefined);
    // Focus returns to the tile the panel came from.
    setTimeout(() => tiles.current?.querySelector<HTMLElement>(`[data-manager="${from}"]`)?.focus());
  };

  return (
    <div
      className="key-property-editor kx-add-sheet"
      role="dialog"
      aria-label="Add to library"
      data-modal-view="add"
      data-dropping={dropping || undefined}
      data-side={manager ?? "files"}
      onDragOver={(e) => {
        if (!carriesFiles(e.dataTransfer)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "copy";
        setDropping(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDropping(false)}
      onDrop={(e) => {
        setDropping(false);
        if (!carriesFiles(e.dataTransfer)) return;
        e.preventDefault();
        e.stopPropagation();
        takeDrop(e.dataTransfer);
      }}
    >
      <SheetHeader
        title="Add to library"
        subtitle={collectionName ? `New sources go into “${collectionName}”.` : "By identifier, from another reference manager, or from files."}
        onClose={onClose}
      />
      <div className="key-property-body">
        <IdentifierField
          ref={field}
          invoke={invoke}
          workspaceId={workspaceId}
          collectionId={collectionId}
          initialText={initialText}
          onAdded={onAdded}
          onSingleAdded={onClose}
          onBusy={(value) => setBusy("ids", value)}
        />
        <div className="kx-add-columns">
          <div className="kx-add-tiles" ref={tiles} role="group" aria-labelledby="kx-add-tiles-title">
            <h3 id="kx-add-tiles-title">From a reference manager</h3>
            {managers.map(({ data: m }) => (
              <button key={m.id} type="button" className="kx-add-tile" data-manager={m.id} aria-pressed={manager === m.id} aria-controls="kx-add-side" onClick={() => choose(manager === m.id ? undefined : m.id)}>
                <span className="kx-add-badge" aria-hidden="true">
                  {m.icon ? <Icon name={m.icon} size={16} /> : m.badge}
                </span>
                <span className="kx-add-tile-text">
                  <strong>{m.name}</strong>
                  <small>{m.detail}</small>
                </span>
                <Icon name="chevronRight" size={11} aria-hidden="true" />
              </button>
            ))}
          </div>
          {current ? (
            <ManagerPanel
              manager={current}
              invoke={invoke}
              workspaceId={workspaceId}
              collectionId={collectionId}
              path={panelPath}
              onBack={back}
              onLeave={onClose}
              onImportFile={importFile}
              onBusy={(value) => setBusy("panel", value)}
            />
          ) : (
            <section className="kx-add-drop" id="kx-add-side" aria-labelledby="kx-add-drop-title" data-dropping={dropping || undefined} aria-busy={adding || undefined}>
              <span className="kx-bib-drop-icon" aria-hidden="true">
                <Icon name="upload" size={18} />
              </span>
              <h3 id="kx-add-drop-title">{adding ? "Adding…" : "Drop files here"}</h3>
              <p>PDFs and other documents, a folder, or a library file from another app.</p>
              {/* A bordered push button: the sheet's one filled button is Add, beside the identifiers. */}
              <Button type="button" disabled={adding} onClick={() => void chooseFiles()}>
                Choose files…
              </Button>
              <small>Library files: .bib, .ris, EndNote XML, .enw, .nbib, CSL-JSON, .csv, .tsv, and EndNote libraries (.enl, .enlp)</small>
            </section>
          )}
        </div>
        {note && (
          <p className={note.tone === "error" ? "kx-inline-error" : "kx-add-status"} role="status">
            {note.text}
          </p>
        )}
        {dropping && manager && (
          <div className="kx-add-dropveil" aria-hidden="true">
            <span>
              <Icon name="upload" size={14} /> Drop to add
            </span>
          </div>
        )}
      </div>
      <SheetFooter
        leading={
          <button
            type="button"
            className="kx-footer-link"
            onClick={() => {
              onClose();
              onBlank();
            }}
          >
            <Icon name="reference" size={13} /> New blank reference
          </button>
        }
      >
        <Button type="button" onClick={onClose}>
          Done
        </Button>
      </SheetFooter>
    </div>
  );
}
