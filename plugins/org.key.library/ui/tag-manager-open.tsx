import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
// Opening the tag manager from anywhere (command palette, tag pages, after a Zotero
// import), and the quiet offer to organise tags once a library arrives with many.
import { useEffect, useState } from "react";
import { toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { plural } from "./tag-analysis";
import { lazyComponent } from "../../../apps/key-office/apps/key/src/renderer/lazy";

// The manager loads when first opened.
export const TagManager = lazyComponent(() => import("./TagManager").then((m) => m.default));

const EVENT = "key:open-tag-manager";
/** Asks for the offer to tidy a workspace’s tags (`detail: { workspaceId }`), after an import. */
export const OFFER_TAG_CLEANUP = "key:offer-tag-cleanup";

export function openTagManager(workspaceId: string, focus?: string) {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { workspaceId, focus } }));
}

/** Mounted once by the shell: shows the manager when asked. */
export function TagManagerHost({ invoke }: { invoke: Invoke }) {
  const [open, setOpen] = useState<{ workspaceId: string; focus?: string }>();
  useEffect(() => {
    const listener = (e: Event) => {
      const detail = (e as CustomEvent).detail as { workspaceId?: string; focus?: string } | undefined;
      if (detail?.workspaceId) setOpen({ workspaceId: detail.workspaceId, focus: detail.focus });
    };
    window.addEventListener(EVENT, listener);
    return () => window.removeEventListener(EVENT, listener);
  }, []);
  if (!open) return null;
  return <TagManager key={open.workspaceId} invoke={invoke} workspaceId={open.workspaceId} focus={open.focus} onClose={() => setOpen(undefined)} />;
}

/** After an import or a first sync: when the tags could use some care, say so with counts. */
export async function offerTagCleanup(invoke: Invoke, workspaceId: string) {
  const index = await libraryAction("library.tag.list", { workspaceId });
  if (index.tags.length < 8) return;
  // The host leaves out the suggestions the manager's user dismissed.
  const suggestions = await libraryAction("library.tag.suggest", { workspaceId });
  if (suggestions.length < 3) return;
  toast(`${plural(index.tags.length, "tag")}, ${plural(suggestions.length, "suggestion")} to tidy them`, undefined, {
    label: "Organise tags…",
    run: () => openTagManager(workspaceId),
  });
}
