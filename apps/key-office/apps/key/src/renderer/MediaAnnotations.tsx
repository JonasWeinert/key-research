import React, { useEffect, useState } from "react";
import type { MediaAnchor, MediaAnnotation } from "./media-types";
import { formatTime } from "./media-video";
export interface AnnotationDraft {
    anchor: MediaAnchor;
    text: string;
}
export function MediaAnnotations({ sourceId, annotations, draft, onCloseDraft, onSave, onDelete, onReveal, onCopy }: {
    sourceId: string;
    annotations: MediaAnnotation[];
    draft?: AnnotationDraft;
    onCloseDraft: () => void;
    onSave: (a: MediaAnnotation) => Promise<void>;
    onDelete: (id: string) => Promise<void>;
    onReveal: (a: MediaAnnotation) => void;
    onCopy: (a: MediaAnnotation) => Promise<void>;
}) {
    const [editing, setEditing] = useState<MediaAnnotation>(), [comment, setComment] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState("");
    const active = editing || draft;
    useEffect(() => { if (draft) {
        setEditing(undefined);
        setComment("");
        setError("");
    } }, [draft]);
    const run = async (fn: () => Promise<void>) => { setBusy(true); setError(""); try {
        await fn();
    }
    catch (e) {
        setError(String(e));
    }
    finally {
        setBusy(false);
    } };
    const close = () => { setEditing(undefined); onCloseDraft(); setComment(""); };
    return <section className="kx-media kx-media-annotations" aria-label="Media annotations"><h3>Annotations</h3>
 {active && <form onSubmit={e => { e.preventDefault(); void run(async () => { const now = Date.now(); await onSave({ id: editing?.id || crypto.randomUUID(), documentId: sourceId, anchor: active.anchor, text: active.text, comment: comment.trim() || undefined, color: editing?.color || "orange", createdAt: editing?.createdAt || now, updatedAt: now }); close(); }); }}>
 <blockquote>{active.text || (active.anchor.kind === "time" ? formatTime(active.anchor.start) : "Selected image region")}</blockquote><label>Comment<textarea aria-label="Annotation comment" value={comment} onChange={e => setComment(e.target.value)} autoFocus/></label><div className="kx-media-toolbar"><button disabled={busy} type="submit">Save annotation</button><button disabled={busy} type="button" onClick={close}>Cancel</button></div></form>}
 <ol>{annotations.map(a => <li key={a.id}><button className="kx-media-anchor" onClick={() => onReveal(a)}>{a.anchor.kind === "time" ? `${formatTime(a.anchor.start)}${a.anchor.end !== undefined ? `–${formatTime(a.anchor.end)}` : ""}` : "Image region"}</button>{a.text && <blockquote>{a.text}</blockquote>}{a.comment && <p>{a.comment}</p>}<div className="kx-media-toolbar"><button disabled={busy} onClick={() => { onCloseDraft(); setEditing(a); setComment(a.comment || ""); setError(""); }}>Edit</button><button disabled={busy} onClick={() => void run(() => onDelete(a.id))}>Delete</button><button disabled={busy} onClick={() => void run(() => onCopy(a))}>Copy link</button></div></li>)}</ol>
 {!annotations.length && !active && <p>Select an image region, a timestamp or caption text to annotate.</p>}{error && <p role="alert">{error}</p>}</section>;
}
