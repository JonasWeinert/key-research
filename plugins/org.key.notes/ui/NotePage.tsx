import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
// A note in its own tab, as a page: an optional cover and icon, a large title, its
// properties (Author, then any field or property the user adds) and the block editor,
// saved as Markdown as you type. Works for standalone notes and for notes on a source.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { NoteCitationsPane, useNoteCitations } from "../../../apps/key-office/apps/key/src/renderer/note-citations";
import "../../../apps/key-office/apps/key/src/renderer/note-citations.css";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import "../../../apps/key-office/apps/key/src/renderer/entity.css";
import { ItemPage, type AppearancePatch } from "../../../apps/key-office/apps/key/src/renderer/item-page-frame";
import { useSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { LibraryPage } from "../../org.key.library/ui/index";
import type { LibraryProperties } from "../../org.key.library/ui/index";
import type { CitationWorks } from "../../org.key.citations/ui/api";
import type { PropertyDefinition, PropertySheetState } from "../../../apps/key-office/apps/key/src/renderer/PropertySheets";
import { shortCreators, type Invoke, type Note, type Source } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { Creator } from "../../org.key.citations/ui/api";
import NoteEditor, { type NoteEditorHandle } from "./note-editor";
import { NOTE_REVEAL_EVENT, takeNoteReveal } from "../../../apps/key-office/apps/key/src/renderer/note-reveal";
import { LibraryButton, NoteLibraryPanel, isLibraryShortcut, useFadingButton } from "./NoteLibrary";
import { noteSources } from "../../../apps/key-office/apps/key/src/renderer/note-sources";
import LinkedFrom from "../../../apps/key-office/apps/key/src/renderer/LinkedFrom";
import { readAppearance } from "../../../apps/key-office/apps/key/src/renderer/page-appearance";

import { notesChanged, noteSaved } from "../../../apps/key-office/apps/key/src/renderer/note-events";
import { FirstUseTip } from "../../../apps/key-office/apps/key/src/renderer/explain";
import { useUiView, visibleActionView } from "../../../apps/key-office/apps/key/src/renderer/actions-react";
export { notesChanged, noteSaved };

type MetaPatch = { fields?: Record<string, unknown>; properties?: Record<string, unknown>; appearance?: AppearancePatch };

type Props = { invoke: Invoke; workspaceId: string; noteId: string; viewId: string };
const noDefinitions = () => ({ definitions: [] as PropertyDefinition[], reload: () => {} });

/** The page's properties (Author, fields, user properties) are the library's
 *  (`org.key.library.page`, `org.key.library.properties`, so they stay while Databases is off)
 *  and the citations' card details `org.key.citations.works`: each shows while its provider is
 *  on. The page is drawn again when its property definitions' provider comes or goes. */
export default function NotePage(props: Props) {
  const properties = useSeam<LibraryProperties>("org.key.library.properties");
  return <NotePageBody key={properties ? "properties" : "plain"} {...props} properties={properties} />;
}

function NotePageBody({ invoke, workspaceId, noteId, viewId, properties }: Props & { properties?: LibraryProperties }) {
  const libraryPage = useSeam<LibraryPage>("org.key.library.page");
  const works = useSeam<CitationWorks>("org.key.citations.works");
  const ItemProperties = libraryPage?.ItemProperties;
  const PropertySheet = properties?.PropertySheet;
  const [note, setNote] = useState<Note>();
  const [source, setSource] = useState<Source>();
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<"saved" | "saving">("saved");
  /** Deleting the note ("Deleting…"), or why it was not deleted: shown where "Saved" is. */
  const [deleting, setDeleting] = useState<string>();
  const [sheet, setSheet] = useState<PropertySheetState>();
  // The note's own citation style and language (kept with its page header), else Settings'.
  const [citationStyle, setCitationStyle] = useState<{ style?: string; locale?: string }>({});
  const latest = useRef<{ title: string; body: string }>({ title: "", body: "" });
  const titleTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const sources = useMemo(() => noteSources(invoke, workspaceId), [invoke, workspaceId]);
  const { definitions, reload: reloadDefinitions } = (properties?.usePropertyDefinitions ?? noDefinitions)(invoke, workspaceId);
  // The library panel beside the note, and the button that opens it.
  const [library, setLibrary] = useState(false);
  const editorApi = useRef<NoteEditorHandle>(null);
  const actionRoot = useRef<HTMLDivElement>(null);
  useUiView(viewId, {
    workspaceId,
    visible: () => !!note && visibleActionView(actionRoot.current),
    selection: () => {
      const range = editorApi.current?.selection();
      return { kind: "note", ids: [noteId], ...(range ? { range } : {}) };
    },
    reveal: anchor => anchor.kind === "pdf" ? false : (editorApi.current?.reveal(anchor.kind === "heading" ? anchor.anchor : anchor.text) ?? false),
  });
  const libraryButton = useRef<HTMLButtonElement>(null);
  const librarySearch = useRef<HTMLTextAreaElement>(null);
  const fading = useFadingButton(libraryButton, library);
  const closeLibrary = () => {
    setLibrary(false);
    editorApi.current?.focus();
  };
  const toggleLibrary = () => (library ? closeLibrary() : setLibrary(true));
  // The Citations pane, the card over citations and the "N citations" status item, as a document's.
  const citations = useNoteCitations(viewId, useCallback(() => editorApi.current?.focus(), []));
  const describeWorks = useMemo(() => works && ((ids: string[]) => works.describeWorks(invoke, workspaceId, ids)), [works, invoke, workspaceId]);

  useEffect(() => {
    let current = true;
    void libraryAction("note.get", { id: noteId, workspaceId })
      .then((loaded) => {
        if (!current) return;
        if (!loaded) return setError("This note no longer exists.");
        latest.current = { title: loaded.title, body: loaded.body };
        const look = (loaded.appearance ?? {}) as Record<string, unknown>;
        setCitationStyle({ style: typeof look.citationStyle === "string" ? look.citationStyle : undefined, locale: typeof look.citationLocale === "string" ? look.citationLocale : undefined });
        setNote(loaded);
        // The tab says the note's own title, not "Untitled note" (S7).
        if (viewId && loaded.title) void shellUi.title(viewId, loaded.title);
        if (loaded.sourceId) void libraryAction("library.source.get", { id: loaded.sourceId, workspaceId }).then((s) => current && setSource(s ?? undefined));
      })
      .catch((e) => current && setError(String(e)));
    return () => {
      current = false;
    };
  }, [invoke, workspaceId, noteId]);

  // Opened at a passage (a highlight's "Used in"): scroll to it once the note is shown.
  const loaded = !!note;
  useEffect(() => {
    if (!loaded) return;
    const reveal = () => {
      const text = takeNoteReveal(noteId);
      if (!text) return;
      let tries = 0;
      const attempt = () => {
        if (editorApi.current?.reveal(text) || ++tries > 10) return;
        setTimeout(attempt, 120);
      };
      setTimeout(attempt, 80);
    };
    reveal();
    const listener = (event: Event) => (event as CustomEvent).detail === noteId && reveal();
    window.addEventListener(NOTE_REVEAL_EVENT, listener);
    return () => window.removeEventListener(NOTE_REVEAL_EVENT, listener);
  }, [loaded, noteId]);

  // Saves run one at a time and each sends the newest title and body, so a slower
  // earlier save can never land after a later one. Property and header edits share the
  // queue but only send their own patch, so they never carry old text.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const enqueue = async <T,>(work: () => Promise<T>) => {
    setSaved("saving");
    const run = queue.current.then(work);
    queue.current = run.catch(() => {});
    const result = await run;
    setSaved("saved");
    return result;
  };
  const save = async (patch: Partial<{ title: string; body: string }>) => {
    latest.current = { ...latest.current, ...patch };
    try {
      await enqueue(() => libraryAction("note.save", { id: noteId, title: latest.current.title, body: latest.current.body, workspaceId }));
      noteSaved(noteId);
      if (patch.title !== undefined) {
        void shellUi.title(viewId, patch.title);
        notesChanged();
      }
    } catch (e) {
      setError(String(e));
    }
  };
  const saveMeta = async (patch: MetaPatch) => {
    try {
      const next = await enqueue(() => libraryAction("note.metadata", { id: noteId, patch, workspaceId }));
      // Only the metadata: the editor keeps what it shows, which may be newer than the row.
      setNote((old) => old && { ...old, fields: next.fields, properties: next.properties, appearance: next.appearance, updatedAt: next.updatedAt });
      noteSaved(noteId);
      if (patch.appearance) notesChanged();
    } catch (e) {
      setError(String(e));
    }
  };

  if (error && !note) return <p className="kx-note-page-error">{error}</p>;
  if (!note) return <div className="kx-note-page" aria-busy="true" />;
  return (
    <div
      ref={actionRoot}
      className="kx-note-shell"
      onPointerMove={fading.onPointerMove}
      onKeyDown={(e) => {
        fading.onKeyDown(e);
        if (citations.onKeyDown(e)) return;
        if (!isLibraryShortcut(e)) return;
        e.preventDefault();
        // From the note it opens the panel, or goes back to it; from inside the panel it closes.
        if (!library) setLibrary(true);
        else if ((e.target as HTMLElement).closest(".kx-note-library")) closeLibrary();
        else librarySearch.current?.focus();
      }}
    >
      {library && <NoteLibraryPanel invoke={invoke} workspaceId={workspaceId} editor={editorApi} onClose={closeLibrary} searchRef={librarySearch} />}
      <div className="kx-note-shell-main">
        <LibraryButton open={library} awake={fading.awake} onToggle={toggleLibrary} buttonRef={libraryButton} />
        <ItemPage
          kind="note"
          className="kx-note-page"
          innerClassName="kx-note-page-inner"
          appearance={readAppearance(note.appearance)}
          onAppearance={(appearance) => void saveMeta({ appearance })}
          media={sources.media}
          defaultIcon="note"
          bar={
            <header className="kx-note-page-head">
              {source ? (
                <button className="kx-note-source" onClick={() => sources.onOpenSource(source.id)}>
                  <Icon name="quote" size={12} />
                  Note on <strong>{source.title || "Untitled"}</strong>
                </button>
              ) : (
                <span className="kx-note-source">
                  <Icon name="note" size={12} />
                  Note
                </span>
              )}
              <span className="kx-spacer" />
              <span className="kx-note-saved" aria-live="polite">
                {deleting ?? (saved === "saving" ? "Saving…" : `Saved · ${new Date(note.updatedAt).toLocaleDateString(undefined, { day: "numeric", month: "short" })}`)}
              </span>
              <details className="kx-menu kx-source-more">
                <summary className="kx-icon-button" title="More" aria-label="More">
                  <Icon name="more" size={14} />
                </summary>
                <div className="kx-menu-popover" onClick={(e) => (e.currentTarget.parentElement as HTMLDetailsElement).removeAttribute("open")}>
                  <button
                    disabled={deleting === "Deleting…"}
                    onClick={async () => {
                      if (!window.confirm("Delete this note? This cannot be undone.")) return;
                      // Said at once; the host's answer follows.
                      setDeleting("Deleting…");
                      try {
                        await libraryAction("note.delete", { id: noteId, workspaceId });
                      } catch (e) {
                        setDeleting(`Not deleted: ${e instanceof Error ? e.message : String(e)}`);
                        return;
                      }
                      notesChanged();
                      setError("This note was deleted.");
                      setNote(undefined);
                    }}
                  >
                    Delete note…
                  </button>
                </div>
              </details>
            </header>
          }
          titleText={note.title}
          details={ItemProperties && {
            summary: noteSummary(note.fields ?? {}, note.properties ?? {}),
            content: (
              <ItemProperties
                id={note.id}
                fields={note.fields ?? {}}
                properties={note.properties ?? {}}
                definitions={definitions}
                onFields={(fields) => void saveMeta({ fields })}
                onProperties={(properties) => void saveMeta({ properties })}
                onEditDefinition={(definition) => setSheet({ mode: "edit", definition, targets: [] })}
                onNewProperty={() => setSheet({ mode: "new", targets: [] })}
              />
            ),
          }}
          title={
            <input
              className="kx-note-title"
              aria-label="Note title"
              placeholder="Untitled"
              defaultValue={note.title}
              onChange={(e) => {
                const title = e.target.value;
                clearTimeout(titleTimer.current);
                titleTimer.current = setTimeout(() => void save({ title }), 300);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  e.currentTarget.closest(".kx-note-page-inner")?.querySelector<HTMLElement>(".ProseMirror")?.focus();
                }
              }}
              autoFocus={!note.title && !note.body}
            />
          }
        >
          {error && <p className="kx-inline-error">{error}</p>}
          <FirstUseTip help="tip.note-cite" anchor=".kx-note-page-inner .ProseMirror" side="above" delay={1500} />
          <NoteEditor
            value={note.body}
            onChange={(body) => void save({ body })}
            searchSources={sources.searchSources}
            resolveSource={sources.resolveSource}
            citationFinder={sources.citationFinder}
            onOpenSource={sources.onOpenSource}
            media={sources.media}
            searchItems={sources.searchItems}
            searchItemsMore={sources.searchItemsMore}
            citeLabel={sources.citeLabel}
            formatCitations={sources.formatCitations}
            formatBibliography={sources.formatBibliography}
            renderCitations={sources.renderCitations}
            checkCitations={sources.checkCitations}
            listCitationStyles={sources.listCitationStyles}
            restoreSource={sources.restoreSource}
            citationStyle={citationStyle}
            onCitationStyle={(next) => {
              setCitationStyle(next);
              void saveMeta({ appearance: { citationStyle: next.style ?? null, citationLocale: next.locale ?? null } as AppearancePatch });
            }}
            onOpenItem={sources.onOpenItem}
            describeWorks={describeWorks}
            showWork={citations.cards.show}
            onCitations={citations.onCitations}
            className="kx-note-page-editor"
            apiRef={editorApi}
          />
          <LinkedFrom invoke={invoke} workspaceId={workspaceId} item={{ kind: "note", id: noteId }} />
          {sheet && PropertySheet && (
            <PropertySheet
              state={sheet}
              invoke={invoke}
              workspaceId={workspaceId}
              definitions={definitions}
              onClose={() => setSheet(undefined)}
              onSaved={reloadDefinitions}
              onCreated={(name) => void saveMeta({ properties: { [name]: "" } })}
            />
          )}
        </ItemPage>
      </div>
      <NoteCitationsPane citations={citations} invoke={invoke} workspaceId={workspaceId} />
    </div>
  );
}

/** The folded details' one line: who wrote it and how many fields and properties it has. */
function noteSummary(fields: Record<string, unknown>, properties: Record<string, unknown>) {
  const creators = Array.isArray(fields.creators) ? (fields.creators as Creator[]) : [];
  const count = Object.keys(fields).filter((k) => k !== "creators").length + Object.keys(properties).length;
  return [shortCreators(creators), count && `${count} ${count === 1 ? "property" : "properties"}`].filter(Boolean).join(" · ") || undefined;
}
