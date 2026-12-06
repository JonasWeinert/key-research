import { registerEditorCommands } from "../../../../apps/key-office/apps/key/src/renderer/commands/registry";
import { attachNoteVim } from "../../../../apps/key-office/apps/key/src/renderer/vim/prosemirror";
import { reportUserBusy } from "../../../../apps/key-office/apps/key/src/renderer/user-busy";
import { createPortal } from "react-dom";
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import type { JSX } from "react";
import type { AnyExtension } from "@tiptap/core";
import { EditorContent, ReactNodeViewRenderer, useEditor } from "@tiptap/react";
import { Placeholder } from "@tiptap/extensions";
import { BlockGutter } from "./blockGutter";
import { BubbleToolbar, normalizeUrl } from "./BubbleToolbar";
import { NoteKeymap, SourceLinks } from "./behaviors";
import { LibraryDrop, insertQuoteAt, insertReferenceAt } from "./insertions";
import { SLASH_ITEMS, NoteMenus, commentSlashItems, embedPluginKey, linkPluginKey, slashPluginKey, sourcePluginKey } from "./menus";
import type { MenuController, MenuState } from "./menus";
import { NoteMedia } from "./mediaBehaviors";
import { QuotePaste } from "./quotePaste";
import { CitePaste } from "./citePaste";
import { CitationCommands } from "./citation-card";
import { BibliographyView } from "./bibliographyView";
import { CalloutView, ImageView, ItemEmbedView, SourceEmbedView, SourceQuoteView, ToggleView, VideoEmbedView, defaultMapCenterSearch } from "./nodeViews";
import { NoteRuntimeExtension } from "./runtime";
import { CitationRefresh, citationAt, noteCitations, placeCitation, removeCitation } from "./citations";
import { CitationPicker } from "./CitationPicker";
import { noteCitationsApi } from "./citations-api";
import { closeCitationCard } from "./citation-card";
import { CheckPanel } from "./CheckPanel";
import type { NoteRuntime, UrlPromptRequest } from "./runtime";
import { Callout, ItemEmbed, NoteBibliography, NoteImage, SourceEmbed, SourceQuote, Toggle, VideoEmbed, buildSchemaExtensions, serializeNote } from "./schema";
import { resolveSourceCached } from "./sourceCache";
import { SuggestionMenu, usePopoverPosition } from "./SuggestionMenu";
import type { SuggestionMenuHandle } from "./SuggestionMenu";
import type { CitationFinderRequest, DraggedItem, NoteCiteItem, NoteCiteResult, NoteCiteStyle, NoteEditorHandle, NoteEditorProps } from "./types";
import { insertDroppedItems, insertLinks, type DropMode } from "./mediaBehaviors";
import { editorTargetFocused, registerEditorTarget, type EditorTarget } from "./targets";
import { revealText } from "./reveal";
import "./note-editor.css";
import { useDismiss, within } from "@key-reader/ui/dismiss";
import { exitSuggestion } from "@tiptap/suggestion";
import { NoteAutoCorrect } from "./autocorrect";

const SAVE_DELAY_MS = 400;
const DEFAULT_PLACEHOLDER = "Type / for blocks, [[ to link, @ to cite";

/** Where a popover for the text at `pos` goes. */
function caretRect(editor: NonNullable<ReturnType<typeof useEditor>>, pos: number) {
  const c = editor.view.coordsAtPos(Math.min(pos, editor.state.doc.content.size));
  return new DOMRect(c.left, c.top, 0, c.bottom - c.top);
}

function buildEditorExtensions(runtime: NoteRuntime, controller: MenuController, variant: "note" | "comment" = "note"): AnyExtension[] {
  const comment = variant === "comment";
  return [
    ...buildSchemaExtensions({
      callout: Callout.extend({ addNodeView: () => ReactNodeViewRenderer(CalloutView) }),
      toggle: Toggle.extend({ addNodeView: () => ReactNodeViewRenderer(ToggleView) }),
      sourceEmbed: SourceEmbed.extend({ addNodeView: () => ReactNodeViewRenderer(SourceEmbedView) }),
      sourceQuote: SourceQuote.extend({ addNodeView: () => ReactNodeViewRenderer(SourceQuoteView) }),
      videoEmbed: VideoEmbed.extend({ addNodeView: () => ReactNodeViewRenderer(VideoEmbedView) }),
      itemEmbed: ItemEmbed.extend({ addNodeView: () => ReactNodeViewRenderer(ItemEmbedView) }),
      bibliography: NoteBibliography.extend({ addNodeView: () => ReactNodeViewRenderer(BibliographyView) }),
      image: NoteImage.extend({ addNodeView: () => ReactNodeViewRenderer(ImageView) }).configure({ inline: false }),
    }),
    NoteMedia,
    LibraryDrop,
    QuotePaste,
    CitePaste,
    CitationCommands,
    NoteRuntimeExtension.configure({ runtime }),
    CitationRefresh,
    Placeholder.configure({
      includeChildren: true,
      showOnlyCurrent: true,
      placeholder: ({ node }) => {
        if (node.type.name === "heading") return `Heading ${node.attrs.level}`;
        if (node.type.name === "sourceQuote") return "Quoted passage…";
        if (node.type.name === "paragraph") return runtime.placeholder();
        return "";
      },
    }),
    NoteKeymap,
    SourceLinks,
    // A comment (R21) has no block gutter and a shorter slash menu.
    ...(comment ? [] : [BlockGutter]),
    NoteMenus.configure({ controller, slashItems: comment ? commentSlashItems() : null }),
    // Key's one AutoCorrect list (Settings › Spelling & AutoCorrect).
    NoteAutoCorrect,
  ];
}

function UrlPrompt({ request, rect, onClose }: { request: UrlPromptRequest; rect: DOMRect | null; onClose: () => void }) {
  const [value, setValue] = useState(request.initial ?? "");
  const { ref, style } = usePopoverPosition(rect, []);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => inputRef.current?.focus(), []);
  useDismiss(true, { refs: [ref], onDismiss: onClose });
  const submit = () => {
    const url = normalizeUrl(value);
    onClose();
    if (url) request.submit(url);
  };
  return (
    <div ref={ref} className="ne-popover ne-url-prompt" style={style} role="dialog" aria-label={request.title}>
      <div className="ne-menu-heading">{request.title}</div>
      <div className="ne-url-row">
        <input
          ref={inputRef}
          className="ne-url-input"
          value={value}
          placeholder={request.placeholder}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submit();
            } else if (e.key === "Escape") {
              e.preventDefault();
              onClose();
            }
          }}
        />
        <button type="button" className="ne-url-submit" onClick={submit} disabled={!value.trim()}>
          Insert
        </button>
      </div>
    </div>
  );
}

/** After items are dropped in as links: turn them into embeds or citations instead. */
function DropChoice({ editor, choice, onClose }: { editor: NonNullable<ReturnType<typeof useEditor>>; choice: { items: DraggedItem[]; from: number; to: number; rect: DOMRect }; onClose: () => void }) {
  const { ref, style } = usePopoverPosition(choice.rect, []);
  useEffect(() => {
    const timer = window.setTimeout(onClose, 7000);
    // Typing goes on writing; presses outside and scrolling away pass through (ui/dismiss).
    document.addEventListener("keydown", onClose, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("keydown", onClose, true);
    };
  }, [onClose]);
  useDismiss(true, { refs: [ref], kind: "passive", onDismiss: onClose });
  const turn = (mode: DropMode) => {
    onClose();
    if (mode === "link") return;
    editor.chain().deleteRange({ from: choice.from, to: choice.to }).run();
    void insertDroppedItems(editor, choice.items, choice.from, mode, false);
  };
  return (
    <div ref={ref} className="ne-popover ne-drop-choice" style={style} role="toolbar" aria-label="Insert as" onMouseDown={(e) => e.preventDefault()}>
      <span>Insert as</span>
      <button type="button" aria-pressed="true" onClick={() => turn("link")}>
        Link
      </button>
      <button type="button" onClick={() => turn("embed")} title="⌥ while dropping">
        Embed
      </button>
      <button type="button" onClick={() => turn("cite")} title="⌘ while dropping">
        Citation
      </button>
    </div>
  );
}

/** The host's citation finder, asked for a new citation at `picker.range` or the one there. */
function finderRequest(
  editor: NonNullable<ReturnType<typeof useEditor>>,
  picker: { range: { from: number; to: number }; initial: NoteCiteItem[]; text?: string; commit?: (items: NoteCiteItem[] | null) => void },
  style: NoteCiteStyle | undefined,
  close: () => void,
): CitationFinderRequest {
  const { doc } = editor.state;
  const counts = new Map<string, number>();
  for (const c of noteCitations(doc)) for (const item of c.items) counts.set(item.id, (counts.get(item.id) ?? 0) + 1);
  const editing = picker.initial.length > 0;
  return {
    mode: editing ? "edit" : "insert",
    initial: picker.initial,
    cited: [...counts].map(([id, count]) => ({ id, count })),
    context: { before: doc.textBetween(Math.max(0, picker.range.from - 120), picker.range.from, " ", " "), after: doc.textBetween(picker.range.to, Math.min(doc.content.size, picker.range.to + 80), " ", " ") },
    style: style?.style || undefined,
    locale: style?.locale || undefined,
    onCommit: (items) => {
      close();
      if (picker.commit) return picker.commit(items);
      if (editor.isDestroyed) return;
      if (items.length) placeCitation(editor, picker.range, items, editing ? picker.text : undefined);
      else if (editing) removeCitation(editor, picker.range);
    },
    onCancel: () => {
      close();
      picker.commit?.(null);
    },
  };
}

export default function NoteEditor(props: NoteEditorProps): JSX.Element {
  const propsRef = useRef(props);
  propsRef.current = props;

  const [menu, setMenu] = useState<MenuState | null>(null);
  const menuRef = useRef<SuggestionMenuHandle>(null);
  const [prompt, setPrompt] = useState<{ request: UrlPromptRequest; rect: DOMRect | null } | null>(null);
  const [dropChoice, setDropChoice] = useState<{ items: DraggedItem[]; from: number; to: number; rect: DOMRect } | null>(null);
  const editorRef = useRef<ReturnType<typeof useEditor>>(null);
  const [citePicker, setCitePicker] = useState<{ range: { from: number; to: number }; initial: NoteCiteItem[]; text?: string; rect: DOMRect; commit?: (items: NoteCiteItem[] | null) => void } | null>(null);
  const [checkPanel, setCheckPanel] = useState<DOMRect | null>(null);
  const menuOpenRef = useRef(false);
  const submitRef = useRef<() => void>(() => undefined);

  const controller = useMemo<MenuController>(
    () => ({
      onOpen: (state) => setMenu(state),
      onUpdate: (state) => setMenu(state),
      onKeyDown: (event) => menuRef.current?.handleKey(event) ?? false,
      onClose: () => setMenu(null),
    }),
    [],
  );

  // Suggestion menus (/, @, [[, ![[) close on presses outside them and on scrolling away; the
  // press goes through (to place the caret) and the editor keeps Escape.
  useDismiss(!!menu, {
    refs: [],
    inside: (target) => within(target, ".ne-menu"),
    kind: "passive",
    escape: false,
    onDismiss: () => {
      const editor = editorRef.current;
      if (editor && !editor.isDestroyed) for (const key of [slashPluginKey, sourcePluginKey, linkPluginKey, embedPluginKey]) exitSuggestion(editor.view, key);
      setMenu(null);
    },
  });

  const runtime = useMemo<NoteRuntime>(
    () => ({
      placeholder: () => propsRef.current.placeholder ?? DEFAULT_PLACEHOLDER,
      // Links, embeds and citations can point at anything; quotes need a source.
      search: (query, mode) =>
        mode === "map"
          ? (propsRef.current.searchMapCenters ?? defaultMapCenterSearch)(query)
          : mode !== "quote" && propsRef.current.searchItems
            ? propsRef.current.searchItems(query)
            : propsRef.current.searchSources(query),
      searchMore: async (query, mode) => (mode !== "quote" && mode !== "map" && propsRef.current.searchItemsMore ? propsRef.current.searchItemsMore(query) : []),
      cite: async (ref, page) => propsRef.current.citeLabel?.(ref, page),
      citeMany: async (cites) => (propsRef.current.formatCitations ? propsRef.current.formatCitations(cites) : []),
      bibliography: async (ids) => propsRef.current.formatBibliography?.(ids),
      // One call for the note's citations and reference list; hosts without it render the two apart.
      renderNote: async (request): Promise<NoteCiteResult> => {
        const p = propsRef.current;
        if (p.renderCitations) return p.renderCitations(request);
        const cites = request.citations.map((c) => {
          const page = Number(c.items[0]?.locator);
          return { id: c.items[0]?.id ?? "", page: Number.isFinite(page) && page > 0 ? page - 1 : undefined };
        });
        const [citations, bibliography] = await Promise.all([cites.length && p.formatCitations ? p.formatCitations(cites) : Promise.resolve([]), request.bibliography ? p.formatBibliography?.(request.ids) : undefined]);
        return { citations, bibliography };
      },
      checkNote: async (request) => (propsRef.current.checkCitations ? propsRef.current.checkCitations(request) : []),
      citationStyle: () => propsRef.current.citationStyle ?? {},
      get setCitationStyle() {
        return propsRef.current.onCitationStyle;
      },
      get listStyles() {
        return propsRef.current.listCitationStyles;
      },
      get restoreSource() {
        return propsRef.current.restoreSource;
      },
      pickCitation: (range) => {
        const editor = editorRef.current;
        if (!editor || editor.isDestroyed) return;
        const at = range.to > range.from ? citationAt(editor.state.doc, range.from) : undefined;
        setCitePicker({ range, initial: at?.items ?? [], text: at?.text, rect: caretRect(editor, range.from) });
      },
      chooseWorks: (initial, at) =>
        new Promise((resolve) => {
          const editor = editorRef.current;
          if (!editor || editor.isDestroyed || !propsRef.current.citationFinder) return resolve(null);
          setCitePicker({ range: at, initial, rect: caretRect(editor, at.from), commit: resolve });
        }),
      get describeWorks() {
        return propsRef.current.describeWorks;
      },
      get showWork() {
        return propsRef.current.showWork;
      },
      openCheck: () => {
        const editor = editorRef.current;
        if (!editor || editor.isDestroyed) return;
        setCheckPanel(caretRect(editor, editor.state.selection.from));
      },
      dropped: (items, from, to) => {
        const editor = editorRef.current;
        if (!editor || editor.isDestroyed) return;
        const c = editor.view.coordsAtPos(Math.min(to, editor.state.doc.content.size));
        setDropChoice({ items, from, to, rect: new DOMRect(c.left, c.top, 0, c.bottom - c.top) });
      },
      resolve: (id) => resolveSourceCached(id, (x) => propsRef.current.resolveSource(x)),
      open: (id, page, quote, placement) => propsRef.current.onOpenSource(id, page, undefined, quote, placement),
      openItem: (item) => {
        const page = item.anchor?.startsWith("page:") ? Number(item.anchor.slice(5)) : undefined;
        if (item.kind === "source" && (!item.anchor || page !== undefined)) propsRef.current.onOpenSource(item.id, page);
        else propsRef.current.onOpenItem?.(item);
      },
      promptUrl: (request) => {
        const editor = editorRef.current;
        let rect: DOMRect | null = null;
        if (editor) {
          const c = editor.view.coordsAtPos(editor.state.selection.from);
          rect = new DOMRect(c.left, c.top, 0, c.bottom - c.top);
        }
        setPrompt({ request, rect });
      },
      get saveImage() {
        const media = propsRef.current.media;
        return media ? (file: File) => media.save(file) : null;
      },
      mediaUrl: (src) => propsRef.current.media?.url(src) ?? src,
      pickMode: "cite",
      lastSourceQuery: null,
      moreQuery: null,
      morePending: false,
    }),
    [],
  );

  // ── saving ───────────────────────────────────────────────────────────────
  // `applied`: the last value loaded from props or emitted by us (echoes are ignored);
  // `baseline`: canonical markdown of that state, so loading a non-canonical file
  // (different table padding, trailing newline…) does not count as an edit
  const applied = useRef(props.value);
  const baseline = useRef<string | null>(null);
  const dirty = useRef(false);
  const timer = useRef<number | null>(null);
  const onChangeRef = useRef(props.onChange);

  const flush = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    const editor = editorRef.current;
    if (!dirty.current || !editor) return;
    dirty.current = false;
    let markdown: string;
    try {
      markdown = serializeNote(editor);
    } catch {
      return;
    }
    // normalisation-only transactions (e.g. the trailing paragraph) change nothing on disk
    if (markdown === baseline.current) return;
    baseline.current = markdown;
    applied.current = markdown;
    onChangeRef.current(markdown);
  }, []);

  const editor = useEditor(
    {
      extensions: buildEditorExtensions(runtime, controller, props.variant),
      content: props.value,
      contentType: "markdown",
      autofocus: props.autoFocus ? "end" : false,
      editable: !props.readOnly,
      immediatelyRender: true,
      shouldRerenderOnTransaction: false,
      editorProps: {
        attributes: { class: "ne-prose", spellcheck: props.readOnly ? "false" : "true", "aria-label": props.variant === "comment" ? "Comment" : "Note" },
        // A comment (R21): ⌘↩ saves it, Escape cancels (unless a menu or picker is open).
        handleKeyDown: (_view, event) => {
          const p = propsRef.current;
          if (p.variant !== "comment" || event.isComposing) return false;
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && p.onSubmit) {
            event.preventDefault();
            submitRef.current();
            return true;
          }
          if (event.key === "Escape" && p.onCancel && !menuOpenRef.current) {
            event.preventDefault();
            p.onCancel();
            return true;
          }
          return false;
        },
        // Typing and scrolling in a note hold every workspace's background work back (throttled).
        handleDOMEvents: {
          keydown: () => (reportUserBusy(), false),
          wheel: () => (reportUserBusy(), false),
        },
      },
      onUpdate: () => {
        dirty.current = true;
        if (timer.current !== null) window.clearTimeout(timer.current);
        timer.current = window.setTimeout(flush, SAVE_DELAY_MS);
      },
      onBlur: () => flush(),
    },
    [],
  );
  editorRef.current = editor;
  menuOpenRef.current = !!menu || !!citePicker || !!prompt;
  // A comment's ⌘↩: the text now, saved first so `onChange` has it too.
  submitRef.current = () => {
    const current = editorRef.current;
    if (!current || current.isDestroyed) return;
    flush();
    let markdown: string;
    try {
      markdown = serializeNote(current);
    } catch {
      return;
    }
    propsRef.current.onSubmit?.(markdown);
  };
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    return registerEditorCommands("note", editor.view.dom, [
      ...SLASH_ITEMS.map(item => ({ id: `block.${item.id}`, title: item.label, category: item.group, keys: item.id === "cite-source" ? { mac: ["Meta+Ctrl+c"], windows: ["Ctrl+Alt+c"], linux: ["Ctrl+Alt+c"] } : undefined,
        enabled: () => editor.isEditable,
        run: () => { const from = editor.state.selection.from; item.run(editor, { from, to: from }); },
      })),
      ...([ ["bold", "Bold", "Mod+b"], ["italic", "Italic", "Mod+i"], ["strike", "Strikethrough", "Mod+Shift+x"], ["code", "Inline code", "Mod+e"] ] as const).map(([id, title, shortcut]) => ({
        id: `format.${id}`, title, category: "Format", shortcut, enabled: () => editor.isEditable,
        run: () => { const chain = editor.chain().focus(); if (id === "bold") chain.toggleBold().run(); else if (id === "italic") chain.toggleItalic().run(); else if (id === "strike") chain.toggleStrike().run(); else chain.toggleCode().run(); },
      })),
    ]);
  }, [editor]);


  // Vim (Settings › Keyboard): inert while the setting is off.
  useEffect(() => (editor && !editor.isDestroyed ? attachNoteVim(editor) : undefined), [editor]);

  // a different note loaded from outside: replace without emitting onChange
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (baseline.current === null) baseline.current = serializeNote(editor);
    if (props.value === applied.current) return;
    flush(); // pending edits go to the callback that belonged to them
    applied.current = props.value;
    editor.commands.setContent(props.value, { contentType: "markdown", emitUpdate: false });
    baseline.current = serializeNote(editor);
    setPrompt(null);
  }, [editor, props.value, flush]);

  // after the value effect, so a flush above still uses the previous callback
  useEffect(() => {
    onChangeRef.current = props.onChange;
  }, [props.onChange]);

  // unmount: save what is left
  useEffect(() => () => flush(), [flush]);

  // The note's citations, for the host's Citations pane and status item (one API with documents).
  useEffect(() => {
    const report = propsRef.current.onCitations;
    if (!editor || !report) return;
    report(noteCitationsApi(editor));
    return () => {
      closeCitationCard(editor, true);
      report(null);
    };
  }, [editor]);

  useEffect(() => {
    if (!editor || editor.isDestroyed || editor.isEditable !== !!props.readOnly) return;
    editor.setEditable(!props.readOnly, false);
    // A view that becomes editable to be written in (a canvas card) takes the cursor.
    if (!props.readOnly && props.autoFocus) editor.commands.focus("end");
  }, [editor, props.readOnly]);

  // The host inserts at the cursor, or at the end of a note that was never written in.
  const touched = useRef(false);
  useEffect(() => {
    if (!editor) return;
    const mark = () => {
      touched.current = true;
    };
    editor.on("focus", mark);
    return () => {
      editor.off("focus", mark);
    };
  }, [editor]);
  useImperativeHandle(
    props.apiRef,
    (): NoteEditorHandle => {
      const ready = () => {
        if (!editor || editor.isDestroyed || !editor.isEditable) return null;
        if (!touched.current) editor.commands.focus("end");
        return editor;
      };
      return {
        insertReference: (ref, mode) => {
          const e = ready();
          if (e) insertReferenceAt(e, ref, mode);
        },
        insertQuote: (quote) => {
          const e = ready();
          if (e) insertQuoteAt(e, quote);
        },
        focus: () => {
          if (editor && !editor.isDestroyed) editor.commands.focus(touched.current ? undefined : "end");
        },
        reveal: (text) => (editor && !editor.isDestroyed ? revealText(editor, text) : false),
        selection: () => {
          if (!editor || editor.isDestroyed) return null;
          const { from, to } = editor.state.selection;
          return { from, to, text: editor.state.doc.textBetween(from, to, "\n") };
        },
      };
    },
    [editor],
  );

  // Editable notes take citations from outside at the cursor (or where it last was).
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = rootRef.current;
    if (!editor || editor.isDestroyed || props.readOnly || !root) return;
    const own: EditorTarget = {
      root,
      insertLinks: (links) => {
        const range = insertLinks(editor, links, editor.state.selection.to);
        if (!range) return null;
        const text = editor.state.doc.textBetween(range.from, range.to);
        return () => {
          if (!editor.isDestroyed && editor.state.doc.textBetween(range.from, range.to) === text) editor.chain().deleteRange(range).run();
        };
      },
      insertHtml: (html) => {
        const from = editor.state.selection.to;
        if (!editor.chain().focus().insertContentAt(from, html).run()) return null;
        const to = editor.state.selection.to;
        return () => {
          if (!editor.isDestroyed) editor.chain().deleteRange({ from, to }).run();
        };
      },
    };
    const focused = () => editorTargetFocused(own);
    editor.on("focus", focused);
    const unregister = registerEditorTarget(own);
    return () => {
      editor.off("focus", focused);
      unregister();
    };
  }, [editor, props.readOnly]);

  const rootClass = ["ne-root", props.compact ? "ne-root--compact" : "", props.variant === "comment" ? "ne-root--comment" : "", props.readOnly ? "ne-root--readonly" : "", props.className ?? ""].filter(Boolean).join(" ");

  return (
    <div className={rootClass} ref={rootRef}>
      <EditorContent editor={editor} className="ne-content" />
      {editor && !props.readOnly && <BubbleToolbar editor={editor} compact={props.variant === "comment"} />}
      {/* Floating menus live at the document root: the shell's panes use CSS containment, which
          would otherwise make them the frame for these fixed-position menus. */}
      {createPortal(<SuggestionMenu ref={menuRef} state={menu} />, document.body)}
      {prompt && createPortal(<UrlPrompt request={prompt.request} rect={prompt.rect} onClose={() => setPrompt(null)} />, document.body)}
      {editor &&
        citePicker &&
        props.citationFinder &&
        props.citationFinder(finderRequest(editor, citePicker, props.citationStyle, () => {
          setCitePicker(null);
          if (!editor.isDestroyed) editor.commands.focus();
        }))}
      {editor &&
        citePicker &&
        !props.citationFinder &&
        createPortal(
          <CitationPicker
            rect={citePicker.rect}
            initial={citePicker.initial}
            search={(query) => runtime.search(query, "cite")}
            resolve={runtime.resolve}
            onOpen={(id) => runtime.open(id)}
            onSubmit={(items) => placeCitation(editor, citePicker.range, items, citePicker.initial.length ? citePicker.text : undefined)}
            onRemove={citePicker.initial.length ? () => removeCitation(editor, citePicker.range) : undefined}
            onClose={() => {
              setCitePicker(null);
              if (!editor.isDestroyed) editor.commands.focus();
            }}
          />,
          document.body,
        )}
      {editor && checkPanel && createPortal(<CheckPanel editor={editor} rect={checkPanel} onClose={() => setCheckPanel(null)} />, document.body)}
      {editor && dropChoice && createPortal(<DropChoice editor={editor} choice={dropChoice} onClose={() => setDropChoice(null)} />, document.body)}
    </div>
  );
}
