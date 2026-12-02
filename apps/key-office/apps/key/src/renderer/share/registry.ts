// Share's registry: what can be shared, and how, for each kind of content. A content type
// registers a provider (`registerShareProvider(kind, target => sections)`); the Share popover
// (SharePopover.tsx) asks every provider for the target's kind, and the generic ones ("*"),
// and shows their actions in four fixed sections, always in this order:
//   Send a copy — the macOS share sheet with a file (the PDF, the document, a note's Markdown)
//   Export as…  — a copy in another format, saved where the person chooses
//   Copy        — a key:// link, a citation, BibTeX, Markdown
//   More        — Print, Reveal in Finder, Open in browser
// Providers only describe actions; each action runs what Key already has (main's document
// export and print, key-cite's citations, the store's BibTeX), never an export of its own.
import type { IconName } from "../icons";
import type { ItemLink } from "../item-link";
import type { ShareTarget as ShareTargetContribution } from "@key/plugin-api";
import { ContributionPoint, type PluginId } from "../contributions/registry";
import { provideSeam, SHELL_SHARE_TARGETS, type ShellShareTargets } from "../contributions/seams";

/** What a Share popover is for: one view's content, or a selection of items. */
export type ShareKind =
  | "pdf"
  | "document"
  | "presentation"
  | "note"
  | "source"
  | "items"
  | "web"
  | "canvas"
  | "entity"
  | "file"
  | "collection"
  | "library"
  | "highlights"
  | "review"
  | "other";

export interface ShareTarget {
  kind: ShareKind;
  /** What the popover's header says ("Growth and inequality", "3 sources"). */
  title: string;
  workspaceId?: string;
  /** The view it came from (a tab's Share button, the tab's menu). */
  viewId?: string;
  /** What links and citations are made of: the item itself, or the selected ones. */
  items?: { item: ItemLink; title: string }[];
  /** Its file on disk: a PDF, a document, a linked file. */
  path?: string;
  /** A web page's address, or where a PDF from the web came from. */
  url?: string;
  /** A PDF opened from the web, not in the library. */
  temp?: boolean;
  /** A collection's id (a collection's bibliography and highlights). */
  collectionId?: string;
  /** A document's copies in other formats (main's File › Export list, the same entries). */
  exports?: { id: string; label: string }[];
  /** A deck's print layouts (main's File › Print Presentation). */
  prints?: { id: string; label: string }[];
  /** What it is still to be completed with by main or the library (a PDF's file and source,
   *  a document's formats): Share is offered for it before that is known. */
  unresolved?: boolean;
  /** Office actions of this document's kind that export (`document.exportFor`, c-roundtrip). */
  exportActions?: { name: string; title: string; options: { value: string; title: string }[] }[];
}

/** Where an action runs from: the popover's anchor (for the share sheet) and the window's library. */
export interface ShareContext {
  at: { x: number; y: number };
  workspaceId?: string;
}

export interface ShareAction {
  /** Unique within its section; a later provider's action with the same id is left out. */
  id: string;
  label: string;
  icon: IconName;
  /** A second line ("PDF · 2.1 MB", "As shown in the library"). */
  detail?: string;
  shortcut?: string;
  disabled?: boolean;
  /** Shown only after "More formats" (progressive disclosure in long lists). */
  secondary?: boolean;
  run(context: ShareContext): void | Promise<void>;
}

export type ShareSectionId = "send" | "export" | "copy" | "more";
export const SECTION_ORDER: ShareSectionId[] = ["send", "export", "copy", "more"];
export const SECTION_TITLES: Record<ShareSectionId, string> = { send: "Send a copy", export: "Export as", copy: "Copy", more: "More" };

export interface ShareSection {
  id: ShareSectionId;
  title: string;
  actions: ShareAction[];
}

/** What a provider gives: actions by section (any order, any subset). */
export type ShareContribution = Partial<Record<ShareSectionId, ShareAction[]>>;
export type ShareProvider = (target: ShareTarget) => ShareContribution | undefined;

/** Share targets are contributions (`shareTargets`, key-plugin-api `ShareTarget`): a provider
 *  for one kind carries the when-condition `share.kind == '<kind>'`; a generic one ("*") none.
 *  First-party providers describe their actions in-process. */
export const shareTargets = new ContributionPoint<ShareTargetContribution, ShareProvider>("shareTargets", (d) => d.id, (d) => (d.when ? 0 : 1));
// Settings › Plugins lists them (`org.key.shell.share-targets`), never importing this module.
provideSeam<ShellShareTargets>("org.key.shell", SHELL_SHARE_TARGETS, { shareTargets });
const registered = new Set<() => void>();
let count = 0;

/** Registers what `kind` can share ("*": every kind) for `owner`. Returns a function that unregisters it. */
export function registerShareProvider(kind: ShareKind | "*", provider: ShareProvider, owner: PluginId = "org.key.shell"): () => void {
  const id = `${owner}.share.${kind === "*" ? "any" : kind}.${count++}`;
  const off = shareTargets.contribute(owner, { id, title: kind, action: "share.show", accepts: ["item"], when: kind === "*" ? null : `share.kind == '${kind}'` }, provider);
  registered.add(off);
  return () => {
    registered.delete(off);
    off();
  };
}

/** The popover's sections for a target: its kind's providers first, then the generic ones;
 *  empty sections are left out. A provider that throws is skipped (the rest still show). */
export function shareSections(target: ShareTarget): ShareSection[] {
  const merged = new Map<ShareSectionId, ShareAction[]>(SECTION_ORDER.map((id) => [id, []]));
  for (const { native: provider } of shareTargets.visible({ "share.kind": target.kind })) {
    let contribution: ShareContribution | undefined;
    try {
      contribution = provider(target);
    } catch {
      continue;
    }
    for (const id of SECTION_ORDER) {
      const list = merged.get(id)!;
      for (const action of contribution?.[id] ?? []) if (!list.some((a) => a.id === action.id)) list.push(action);
    }
  }
  return SECTION_ORDER.map((id) => ({ id, title: SECTION_TITLES[id], actions: merged.get(id)! })).filter((s) => s.actions.length);
}

/** Whether a target has anything to share (the Share button is dimmed when not). */
export const canShare = (target: ShareTarget | undefined) => !!target && (!!target.unresolved || shareSections(target).some((s) => s.actions.some((a) => !a.disabled)));

/** Tests: forget every provider. */
export function resetShareProviders() {
  [...registered].forEach((off) => off());
  registered.clear();
}
