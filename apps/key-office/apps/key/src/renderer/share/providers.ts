import { libraryAction } from "../actions-library";
// What each kind of content shares (registry.ts). Every action runs what Key already does
// elsewhere: main's document export and print (`export-document`, `print-document`), the share
// sheet and its copies (main/share.ts), key-cite's citations (item-actions.ts), the store's
// BibTeX and the Export references / Export highlights sheets.
import { bridge, type Invoke } from "../library-api";
import { copyCitation, copyCollectionBibliography, copyInTextCitation, copyItemLink, shellContext, toast, writeClipboard } from "../item-actions";
import { citationsCopy, citationsExport } from "../contributions/citations";
import { openHighlightExport } from "../export-events";
import { couldNot } from "../../shared/plain-error";
import { registerShareProvider, type ShareAction, type ShareContext, type ShareContribution, type ShareTarget } from "./registry";
import { shellUi } from "../actions-shell";
import { shortcutLabel } from "../contributions/shortcuts";
import type { UiActionParams } from "../../shared/actions-ui";

/** A copy action's shortcut, from the command's effective binding. */
const shortcut = (command: string) => {
  const label = shortcutLabel(command);
  return label ? { shortcut: label } : {};
};

const reported = (what: string, run: (context: ShareContext) => Promise<unknown>) => async (context: ShareContext) => {
  try {
    await run(context);
  } catch (e) {
    toast(couldNot(what, e));
  }
};

/** The share sheet with what main makes or has (main/share.ts, the `share-sheet` tab action). */
export const shareSheet = (at: ShareContext["at"], payload: Omit<UiActionParams["os.share.show"], "windowId" | "x" | "y">) => shellUi.shareSheet({ ...payload, x: at.x, y: at.y });

const sources = (t: ShareTarget) => (t.items ?? []).filter(({ item }) => item.kind === "source");
const wholeSources = (t: ShareTarget) => sources(t).filter(({ item }) => !item.anchor);
const invoker = (): { invoke?: Invoke; workspaceId?: string } => shellContext();

/** Copy link, reference, in-text citation and BibTeX for the target's sources and items. */
function copyActions(t: ShareTarget): ShareAction[] {
  const items = t.items ?? [];
  if (!items.length) return [];
  const { invoke, workspaceId = t.workspaceId } = invoker();
  const cited = sources(t);
  const ids = wholeSources(t).map(({ item }) => item.id);
  return [
    { id: "link", label: items.length > 1 ? `Copy ${items.length} links` : "Copy link", icon: "link", ...shortcut("copy-link"), detail: "Opens it in Key", run: () => copyItemLink(items) },
    ...(cited.length && invoke && workspaceId && citationsCopy()
      ? [
          { id: "reference", label: cited.length > 1 ? "Copy references" : "Copy reference", icon: "cite" as const, ...shortcut("copy-citation"), detail: "In your citation style", run: () => copyCitation(invoke, workspaceId, cited.map((i) => i.item)) },
          { id: "in-text", label: "Copy in-text citation", icon: "cite" as const, ...shortcut("copy-in-text"), run: () => copyInTextCitation(invoke, workspaceId, cited.map((i) => i.item)) },
        ]
      : []),
    ...(ids.length && invoke && workspaceId && citationsCopy()
      ? [
          {
            id: "bibtex",
            label: "Copy BibTeX",
            icon: "copy" as const,
            run: reported("copy BibTeX", async () => {
              await writeClipboard(await libraryAction("library.bibliography.copy", { workspaceId, ids, format: "bibtex" }));
              toast(ids.length > 1 ? `BibTeX for ${ids.length} sources copied` : "BibTeX copied");
            }),
          },
        ]
      : []),
  ];
}

/** Export references (BibTeX, RIS, EndNote, CSL-JSON…) and highlights (Markdown) for sources. */
function sourceExports(t: ShareTarget): ShareAction[] {
  const ids = wholeSources(t).map(({ item }) => item.id);
  const workspaceId = t.workspaceId ?? invoker().workspaceId;
  if (!ids.length && !t.collectionId) return [];
  const request = t.collectionId ? { workspaceId, collectionId: t.collectionId } : { workspaceId, ids };
  // References are org.key.citations' export sheet (gone while it is off).
  const sheets = citationsExport();
  return [
    ...(sheets ? [{ id: "references", label: "References…", icon: "references" as const, detail: "BibTeX, RIS, CSL-JSON, EndNote, CSV", run: () => void sheets.open(request) }] : []),
    { id: "highlights", label: "Highlights…", icon: "fileMarkdown", detail: "Markdown, for Obsidian and others", run: () => void openHighlightExport({ ...request, title: ids.length === 1 ? t.title : t.collectionId ? `“${t.title}”` : undefined }) },
  ];
}

/** A file on disk: sent as it is, revealed, printed when it is a PDF. */
function fileActions(t: ShareTarget, kindLabel: string): ShareContribution {
  if (!t.path) return {};
  const path = t.path;
  return {
    send: [{ id: "file", label: `${kindLabel} file`, icon: kindLabel === "PDF" ? "filePdf" : "file", detail: "Mail, Messages, AirDrop…", run: ({ at }) => shareSheet(at, { paths: [path] }).then(() => undefined) }],
    more: [
      ...(/\.pdf$/i.test(path) ? [{ id: "print", label: "Print…", icon: "print" as const, run: reported("print", () => shellUi.sharePrint(path, t.title)) }] : []),
      { id: "reveal", label: "Show in Finder", icon: "reveal", run: () => shellUi.revealPath(path) },
    ],
  };
}

// ── Kinds ────────────────────────────────────────────────────────────────────

/** A PDF in the reader: the file, its highlights and its reference. */
function pdfProvider(t: ShareTarget): ShareContribution {
  const file = fileActions(t, "PDF");
  return {
    send: [...(file.send ?? []), ...(t.temp && t.url ? [{ id: "web-link", label: "Link to the PDF", icon: "globe" as const, detail: t.url, run: ({ at }: ShareContext) => shareSheet(at, { urls: [t.url!] }).then(() => undefined) }] : [])],
    export: sourceExports(t),
    copy: copyActions(t),
    more: [
      ...(file.more ?? []),
      ...(t.temp && t.url ? [{ id: "browser", label: "Open in Default Browser", icon: "external" as const, run: () => shellUi.openUrl({ url: t.url!, external: true }).then(() => undefined) }] : []),
    ],
  };
}

/** A source's page (any kind of source), or one source picked anywhere. */
function sourceProvider(t: ShareTarget): ShareContribution {
  const file = fileActions(t, /\.pdf$/i.test(t.path ?? "") ? "PDF" : "Original");
  return {
    send: [...(file.send ?? []), ...(t.url ? [{ id: "web-link", label: "Web address", icon: "globe" as const, detail: t.url, run: ({ at }: ShareContext) => shareSheet(at, { urls: [t.url!] }).then(() => undefined) }] : [])],
    export: sourceExports(t),
    copy: copyActions(t),
    more: file.more,
  };
}

/** Several items (library rows, a selection): links and citations for all, files of sources. */
function itemsProvider(t: ShareTarget): ShareContribution {
  const ids = wholeSources(t).map(({ item }) => item.id);
  const workspaceId = t.workspaceId ?? invoker().workspaceId;
  return {
    send: ids.length
      ? [
          {
            id: "files",
            label: ids.length > 1 ? `Their files (${ids.length})` : "Its file",
            icon: "file",
            detail: "The sources' PDFs and other files",
            run: reported("share the files", async ({ at }) => {
              const { invoke } = invoker();
              if (!invoke || !workspaceId) return;
              const page = await libraryAction("library.source.list", { workspaceId, ids, limit: ids.length, offset: 0 });
              const paths = page.items.map((s) => s.filePath).filter((p): p is string => !!p);
              if (!paths.length) return toast(ids.length > 1 ? "None of these sources has a file" : "This source has no file");
              await shareSheet(at, { paths });
            }),
          },
        ]
      : [],
    export: sourceExports(t),
    copy: copyActions(t),
  };
}

/** A note: its Markdown, sent, saved or copied. */
function noteProvider(t: ShareTarget): ShareContribution {
  const note = t.items?.[0];
  const markdown = async () => {
    const { invoke, workspaceId = t.workspaceId } = invoker();
    if (!invoke || !workspaceId || !note) throw Error("The note is not open");
    const found = await invoke<{ body?: string } | null>("store_note", { id: note.item.id }, workspaceId);
    return found?.body ?? "";
  };
  return {
    send: [{ id: "markdown-file", label: "Markdown file", icon: "fileMarkdown", detail: "Mail, Messages, AirDrop…", run: reported("share the note", async ({ at }) => shareSheet(at, { textFile: { text: await markdown(), name: t.title, extension: "md" } })) }],
    export: [{ id: "markdown", label: "Markdown…", icon: "fileMarkdown", run: reported("export the note", async () => shellUi.shareSave({ text: await markdown(), name: t.title, extension: "md", filterName: "Markdown" })) }],
    copy: [
      ...copyActions(t),
      {
        id: "copy-markdown",
        label: "Copy as Markdown",
        icon: "copy",
        run: reported("copy the note", async () => {
          await writeClipboard(await markdown());
          toast("Markdown copied");
        }),
      },
    ],
  };
}

/** A document or deck in its tab: the file, a PDF of it, every format main's File › Export
 *  has (the same list), Export for Zotero/Word/Plain, print. */
function documentProvider(t: ShareTarget): ShareContribution {
  const viewId = t.viewId;
  if (!viewId) return {};
  const deck = t.kind === "presentation";
  const own = deck ? "PowerPoint" : "Word";
  const exports = t.exports ?? [];
  const primary = new Set(deck ? ["pdf", "pptx"] : ["pdf", "docx", "md"]);
  return {
    send: [
      { id: "file", label: `${own} file`, icon: deck ? "fileSlides" : "doc", detail: t.path ? "As it is saved" : "A copy of this new document", run: ({ at }) => shareSheet(at, { document: { viewId } }).then(() => undefined) },
      { id: "pdf", label: "PDF", icon: "filePdf", detail: deck ? "The slides" : "As laid out", run: reported("make the PDF", ({ at }) => shareSheet(at, { document: { viewId, format: "pdf" } })) },
    ],
    export: [
      ...exports.map((f) => ({
        id: `format:${f.id}`,
        label: `${f.label}…`,
        icon: (f.id === "pdf" || f.id.startsWith("pdf-") ? "filePdf" : f.id === "md" ? "fileMarkdown" : f.id === "html" ? "fileHtml" : "doc") as ShareAction["icon"],
        secondary: !primary.has(f.id),
        run: () => shellUi.exportDocument(viewId, f.id).then(() => undefined),
      })),
      // Export for Zotero / Word / Plain citations (an office action), when main's list has no entry for it.
      ...(t.exportActions ?? []).flatMap((a) =>
        a.options.map((o) => ({
          id: `action:${a.name}:${o.value}`,
          label: `${o.title}…`,
          icon: "cite" as const,
          detail: "A Word copy; this document stays as it is",
          run: reported("export the document", () => shellUi.shareOfficeExport({ viewId, action: a.name, option: o.value, label: o.title })),
        })),
      ),
    ],
    copy: copyActions(t),
    more: [
      ...(t.prints?.length
        ? t.prints.map((p, i) => ({ id: `print:${p.id}`, label: i === 0 ? "Print…" : `Print ${p.label.replace(/…$/, "")}…`, icon: "print" as const, secondary: i > 0, run: () => shellUi.printDocument({ viewId, ...JSON.parse(p.id) }).then(() => undefined) }))
        : [{ id: "print", label: "Print…", icon: "print" as const, run: () => shellUi.printDocument({ viewId }).then(() => undefined) }]),
      ...(t.path ? [{ id: "reveal", label: "Show in Finder", icon: "reveal" as const, run: () => shellUi.revealPath(t.path!) }] : []),
    ],
  };
}

/** A browser tab: its address. */
function webProvider(t: ShareTarget): ShareContribution {
  if (!t.url) return {};
  const url = t.url;
  return {
    send: [{ id: "web-link", label: "Link", icon: "globe", detail: url, run: ({ at }) => shareSheet(at, { urls: [url] }).then(() => undefined) }],
    copy: [
      {
        id: "web-copy",
        label: "Copy address",
        icon: "link",
        run: async () => {
          await writeClipboard(url, `<a href="${url.replace(/"/g, "&quot;")}">${t.title.replace(/</g, "&lt;")}</a>`);
          toast("Address copied");
        },
      },
    ],
    more: [{ id: "browser", label: "Open in Default Browser", icon: "external", run: () => shellUi.openUrl({ url, external: true }).then(() => undefined) }],
  };
}

/** A file in a linked folder (not a document open in its tab). */
const fileProvider = (t: ShareTarget): ShareContribution => ({ ...fileActions(t, "The"), copy: copyActions(t) });

/** A collection: its bibliography, references and highlights. */
function collectionProvider(t: ShareTarget): ShareContribution {
  const { invoke, workspaceId = t.workspaceId } = invoker();
  const id = t.collectionId;
  return {
    export: sourceExports(t),
    copy: id && invoke && workspaceId && citationsCopy() ? [{ id: "bibliography", label: "Copy bibliography", icon: "bibliography", detail: "In your citation style", run: () => copyCollectionBibliography(invoke, workspaceId, id, t.title) }] : [],
  };
}

/** The library as a whole (nothing selected): its references. */
function libraryProvider(t: ShareTarget): ShareContribution {
  const workspaceId = t.workspaceId ?? invoker().workspaceId;
  const sheets = citationsExport();
  return { export: sheets ? [{ id: "references", label: "References…", icon: "references", detail: "The whole library: BibTeX, RIS, CSL-JSON…", run: () => void sheets.open({ workspaceId }) }] : [] };
}

/** Canvases, people, venues, topics, tags: a link. */
const linkOnly = (t: ShareTarget): ShareContribution => ({ copy: copyActions(t) });

let installed = false;
/** Registers Key's own providers (once; the shell does this at start; `again` for tests). */
export function installShareProviders(again = false) {
  if (installed && !again) return;
  installed = true;
  registerShareProvider("pdf", pdfProvider, "org.key.pdf");
  registerShareProvider("source", sourceProvider, "org.key.library");
  registerShareProvider("items", itemsProvider, "org.key.library");
  registerShareProvider("note", noteProvider, "org.key.notes");
  registerShareProvider("document", documentProvider, "org.key.office");
  registerShareProvider("presentation", documentProvider, "org.key.office");
  registerShareProvider("web", webProvider, "org.key.web");
  registerShareProvider("file", fileProvider, "org.key.files");
  registerShareProvider("collection", collectionProvider, "org.key.library");
  registerShareProvider("library", libraryProvider, "org.key.library");
  registerShareProvider("canvas", linkOnly, "org.key.canvas");
  registerShareProvider("entity", linkOnly, "org.key.library");
}
