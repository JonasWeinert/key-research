// A library source's place in the workspace's reviews, on its source page: drawn there through
// the seam org.key.review.source (ui/api.ts), so it goes when org.key.review is turned off.
// Its styles stay with the source page (source-full-texts.css).
import { useCallback, useEffect, useState } from "react";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { ActionRunError } from "../../../apps/key-office/apps/key/src/shared/actions";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { libraryChanged, onLibraryChanged } from "../../../apps/key-office/apps/key/src/renderer/library-nav";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { reviewAction } from "./review-actions";
import { DiffChip, LinkDiffSheet } from "./review-link-sync";
import { savedViewer } from "./review-api";

/** Where this source is in the workspace's reviews (linked records share its full text): each
 *  link with a quiet "N fields differ" chip that compares the two descriptions, and review
 *  records that may be this work, to confirm or reject here. Changes made here are undone with
 *  the library's ⌘Z (both sides together). */
export function ReviewLinks({ invoke, workspaceId, sourceId }: { invoke: Invoke; workspaceId: string; sourceId: string }) {
  type Link = { reviewId: string; reviewName: string; recordId: string; state: string; differ?: number };
  type Maybe = { reviewId: string; reviewName: string; recordId: string; kind: string; reason: string; record: { title: string; byline: string } };
  const [links, setLinks] = useState<Link[]>([]);
  const [maybe, setMaybe] = useState<Maybe[]>([]);
  const [comparing, setComparing] = useState<Link>();
  const [status, setStatus] = useState("");
  const load = useCallback(() => {
    void reviewAction<Link[]>(workspaceId, "library.review.linksForSource", { sourceId }).then((l) => setLinks(l ?? []), () => setLinks([]));
    void reviewAction<Maybe[]>(workspaceId, "library.review.linkSuggestionsForSource", { sourceId }).then((l) => setMaybe(l ?? []), () => setMaybe([]));
  }, [invoke, workspaceId, sourceId]);
  useEffect(load, [load]);
  useEffect(() => onLibraryChanged(load), [load]);
  useEffect(() => {
    const on = (window as unknown as { key: { on?(e: string, f: () => void): () => void } }).key.on;
    const offs = ["review-changed", "source-metadata-changed", "library-changed"].map((e) => on?.(e, load));
    return () => offs.forEach((o) => o?.());
  }, [load]);
  const actor = (reviewId: string) => savedViewer(reviewId) ?? "library";
  const say = (text: string) => {
    setStatus(text);
    setTimeout(() => setStatus(""), 5000);
  };
  const decide = async (m: Maybe, yes: boolean) => {
    try {
      await reviewAction(workspaceId, yes ? "library.review.linkConfirm" : "library.review.linkReject", { reviewId: m.reviewId, recordId: m.recordId, sourceId, origin: "library", actor: actor(m.reviewId) });
      say(yes ? `Linked with the record in ${m.reviewName}. ⌘Z undoes it.` : "Marked as a different work. ⌘Z undoes it.");
      libraryChanged();
      load();
    } catch (e) {
      say(e instanceof ActionRunError ? e.failure.message : String(e).replace(/^Error: (Error invoking remote method '[^']+': )?(Error: )?/, ""));
    }
  };
  if (!links.length && !maybe.length) return null;
  const open = (reviewId: string, reviewName: string, recordId?: string) =>
    void shellUi.openContent({ section: "review", workspaceId, entityId: reviewId, title: reviewName, recordId, stage: "ta" });
  return (
    <div className="kx-review-links-block">
      {links.length > 0 && (
        <p className="kx-review-links">
          {links.map((l) => (
            <span key={`${l.reviewId}:${l.recordId}`} className="kx-review-link-item">
              <button type="button" className="kx-review-link" title="Open the review (this record shares the source's full text)" onClick={() => open(l.reviewId, l.reviewName)}>
                <Icon name="checklist" size={11} />
                In review {l.reviewName} — {l.state}
              </button>
              <DiffChip count={l.differ ?? 0} onClick={() => setComparing(l)} />
            </span>
          ))}
        </p>
      )}
      {maybe.map((m) => (
        <div key={`${m.reviewId}:${m.recordId}`} className="kx-review-maybe" data-possible-source="">
          <Icon name="checklist" size={12} />
          <span>
            Possibly in review {m.reviewName}: <strong>{m.record.title || "Untitled"}</strong> <small>{m.record.byline}</small>
          </span>
          <button type="button" className="kx-page-action" onClick={() => void decide(m, false)}>
            Different work
          </button>
          <button type="button" className="kx-page-action kx-page-action-primary" onClick={() => void decide(m, true)}>
            Same work — link
          </button>
        </div>
      ))}
      {status && (
        <p className="kx-review-links-status" role="status">
          {status}
        </p>
      )}
      {comparing && (
        <LinkDiffSheet
          invoke={invoke}
          workspaceId={workspaceId}
          reviewId={comparing.reviewId}
          recordId={comparing.recordId}
          actor={actor(comparing.reviewId)}
          origin="library"
          onClose={() => setComparing(undefined)}
          onDone={(message) => {
            say(`${message}. ⌘Z undoes it.`);
            libraryChanged();
            load();
          }}
        />
      )}
    </div>
  );
}
