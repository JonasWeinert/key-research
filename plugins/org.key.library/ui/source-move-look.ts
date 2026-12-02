// Quick Look's Add to library and Add to Inbox (registerLookActions), through the source move
// (source-move.ts): a web result goes in whole (abstract, link, identifiers, PDF address) and
// fills in a source the library has rather than adding it twice; a linked file becomes a source
// with that file. The Inbox shows its own actions for its works.
import type { WebHit } from "../../org.key.web/ui/web-hits";
import { shellContext, toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { registerLookActions, type LookEntry } from "../../../apps/key-office/apps/key/src/renderer/quick-look-model";
import { isPluginEnabled } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { addWorkToLibrary, moveSource, type MoveResult } from "./source-move";
import type { DetailWork } from "./item-detail";

/** A web result as Quick Look shows it (the hit rides along for the add). */
export const webLookEntry = (hit: WebHit, inLibrary?: string | null): LookEntry => ({
  key: `web:${hit.key}`,
  title: hit.title,
  work: { title: hit.title, authors: hit.authors, year: hit.year ?? null, venue: hit.venue ?? null, abstract: hit.abstract ?? null, doi: hit.doi ?? null, landingUrl: hit.landingUrl ?? null, pdfUrl: hit.pdfUrl ?? null, kindLabel: inLibrary ? "In your library" : "Web result", hit, inLibrary } as DetailWork,
});

const said = (out: MoveResult) =>
  toast(out.state === "inbox" ? (out.existed ? "Already in your Inbox" : "Saved to your Inbox") : out.created ? "Added to the library" : out.changed.length ? "Already in your library: its details were filled in" : "Already in your library");

registerLookActions((entry, info) => {
  const { invoke, workspaceId } = shellContext();
  // The library's own actions: none while it is off.
  if (!invoke || !workspaceId || entry.key.startsWith("inbox:") || !isPluginEnabled("org.key.library")) return [];
  const failed = (e: unknown) => toast(`Couldn't add it: ${String(e).replace(/^Error: /, "")}`);
  const work = entry.work as (DetailWork & { hit?: WebHit; inLibrary?: string | null }) | undefined;
  if (work?.title) {
    const hit = (work.hit ?? work) as unknown as Record<string, unknown>;
    const add = (inbox: boolean) => () =>
      void addWorkToLibrary(invoke, workspaceId, hit, { inbox, origin: { kind: "quicklook", label: "Quick Look" } })
        .then(said)
        .catch(failed);
    if (work.inLibrary) return [{ id: "add-library", label: "In your library", icon: "check", disabled: true, run: () => {} }];
    return [
      { id: "add-library", label: "Add to library", icon: "plus", run: add(false) },
      { id: "add-inbox", label: "Add to Inbox", icon: "inbox", run: add(true) },
    ];
  }
  const file = info?.file && !info.file.missing && !info.source ? info.file : undefined;
  if (!file) return [];
  const add = () =>
    void moveSource(workspaceId, { title: info?.title ?? entry.title ?? file.path.split("/").pop(), attachments: [{ kind: "file", path: file.path }] }, { kind: "quicklook", label: "Quick Look" })
      .then(said)
      .catch(failed);
  return [{ id: "add-library", label: "Add to library", icon: "plus", run: add }];
});
