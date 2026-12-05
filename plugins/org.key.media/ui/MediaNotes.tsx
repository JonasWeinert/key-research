// A video's notes, beside it: a quiet "Add a note at 0:05" field that opens into a note box
// (it pauses the video while you write, if you like, and plays on when you save), a quoted clip
// in the note (frame, a chip that plays the stretch, the words said), then the notes in time
// order. The one being watched is marked as the video plays. A note is one annotation: its
// stretch is the anchor, the quoted words its text, what you wrote its comment.
import React, { useEffect, useRef, useState } from "react";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import type { MediaAnnotation, TimeAnchor } from "./media-types";
import { formatTime, rangeLabel } from "./media-video";
import type { FrameGrabber } from "./media-frames";

export interface NoteRequest {
    /** Changes with every request, so the same request twice still opens or quotes. */
    seq: number;
    at: number;
    clip?: { anchor: TimeAnchor; quote: string };
}

const when = (ms: number) => {
    const d = new Date(ms), now = new Date(), day = 86400000;
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const hm = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
    if (ms >= start) return `Today, ${hm}`;
    if (ms >= start - day) return `Yesterday, ${hm}`;
    return d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" });
};

function Thumb({ t, frames }: { t: number; frames?: FrameGrabber }) {
    const canvas = useRef<HTMLCanvasElement>(null);
    useEffect(() => { if (frames && canvas.current) frames.draw(t, canvas.current); }, [t, frames]);
    return frames ? <canvas ref={canvas} width={144} height={81} aria-hidden="true" /> : null;
}

export function Clip({ anchor, quote, frames, onPlay, onRemove }: { anchor: TimeAnchor; quote: string; frames?: FrameGrabber; onPlay: (a: TimeAnchor) => void; onRemove?: () => void }) {
    return <div className="kx-mv-clip" data-thumb={!!frames || undefined}>
      {frames && <button className="kx-mv-clip-frame" title="Play this clip" aria-label={`Play ${rangeLabel(anchor.start, anchor.end)}`} onClick={e => { e.stopPropagation(); onPlay(anchor); }}><Thumb t={anchor.start} frames={frames} /></button>}
      <div className="kx-mv-clip-body">
        <button className="kx-mv-chip" title="Play this clip" onClick={e => { e.stopPropagation(); onPlay(anchor); }}><Icon name="play" size={8} />{rangeLabel(anchor.start, anchor.end)}</button>
        {quote && <q>{quote}</q>}
      </div>
      {onRemove && <button className="kx-mv-btn icon sm kx-mv-clip-remove" title="Remove quote" aria-label="Remove quote" onClick={onRemove}><Icon name="close" size={9} /></button>}
    </div>;
}

export function MediaNotes({ sourceId, annotations, time, request, frames, hot, onHot, onSeek, onPlay, onSave, onDelete, onCopy, onWriting, pauseWhileWriting, onPauseWhileWriting }: {
    sourceId: string;
    annotations: MediaAnnotation[];
    time: number;
    request?: NoteRequest;
    frames?: FrameGrabber;
    hot?: string;
    onHot?: (id?: string) => void;
    onSeek: (t: number) => void;
    onPlay: (a: TimeAnchor) => void;
    onSave: (a: MediaAnnotation) => Promise<void>;
    onDelete: (id: string) => Promise<void>;
    onCopy: (a: MediaAnnotation) => Promise<void>;
    /** The note box opened (true) or closed (false: saved or discarded). */
    onWriting?: (open: boolean, saved: boolean) => void;
    pauseWhileWriting: boolean;
    onPauseWhileWriting: (on: boolean) => void;
}) {
    const [open, setOpen] = useState(false), [at, setAt] = useState(0), [clip, setClip] = useState<NoteRequest["clip"]>(), [comment, setComment] = useState(""), [editing, setEditing] = useState<MediaAnnotation>();
    const [busy, setBusy] = useState(false), [error, setError] = useState(""), [removed, setRemoved] = useState<MediaAnnotation>(), [copied, setCopied] = useState<string>(), [flash, setFlash] = useState(false);
    const box = useRef<HTMLTextAreaElement>(null), list = useRef<HTMLDivElement>(null), seen = useRef(request?.seq);
    const begin = (t: number) => { if (!open) { setOpen(true); setAt(Math.floor(t)); setError(""); onWriting?.(true, false); } };
    useEffect(() => {
        if (!request || request.seq === seen.current) return; seen.current = request.seq;
        begin(request.at);
        if (request.clip) { setClip(request.clip); setFlash(true); window.setTimeout(() => setFlash(false), 450); }
        window.setTimeout(() => box.current?.focus(), 0);
    }, [request]);
    const close = (saved: boolean) => { setOpen(false); setClip(undefined); setComment(""); setEditing(undefined); setError(""); onWriting?.(false, saved); };
    const run = async (fn: () => Promise<void>) => { setBusy(true); setError(""); try { await fn(); } catch (e) { setError(String(e)); } finally { setBusy(false); } };
    const save = () => {
        if (!clip && !comment.trim()) return close(false);
        void run(async () => {
            const now = Date.now();
            await onSave({ id: editing?.id || crypto.randomUUID(), documentId: sourceId, anchor: clip?.anchor ?? { kind: "time", start: at }, text: clip?.quote ?? "", comment: comment.trim() || undefined, color: editing?.color || "orange", createdAt: editing?.createdAt || now, updatedAt: now });
            close(true);
        });
    };
    const edit = (a: MediaAnnotation) => {
        if (a.anchor.kind !== "time") return;
        if (!open) onWriting?.(true, false);
        setOpen(true); setEditing(a); setAt(a.anchor.start); setComment(a.comment || ""); setError("");
        setClip(a.text || a.anchor.end !== undefined ? { anchor: a.anchor, quote: a.text } : undefined);
        window.setTimeout(() => box.current?.focus(), 0);
    };
    const remove = (a: MediaAnnotation) => void run(async () => { await onDelete(a.id); setRemoved(a); });
    useEffect(() => { if (!removed) return; const t = window.setTimeout(() => setRemoved(undefined), 6000); return () => window.clearTimeout(t); }, [removed]);
    const notes = annotations.filter((a): a is MediaAnnotation & { anchor: TimeAnchor } => a.anchor?.kind === "time" && a.id !== editing?.id).sort((a, b) => a.anchor.start - b.anchor.start);
    return <section className="kx-mv-notes" aria-label="Notes">
  <div className="kx-mv-compose" data-open={open || undefined} data-flash={flash || undefined}>
    {!open ? <button className="kx-mv-compose-closed" onClick={() => { begin(time); window.setTimeout(() => box.current?.focus(), 0); }}><Icon name="note" size={13} />Add a note at {formatTime(time)}<span className="kx-mv-push" /><kbd>N</kbd></button> : <>
      <div className="kx-mv-compose-head">{editing ? "Edit note" : "New note"}{!clip && <button className="kx-mv-chip" title="Go to this moment" onClick={() => onSeek(at)}><Icon name="play" size={8} />{formatTime(at)}</button>}<span className="kx-mv-push" /><button className="kx-mv-btn icon sm" title="Discard (Esc)" aria-label="Discard note" onClick={() => close(false)}><Icon name="close" size={10} /></button></div>
      {clip && <Clip anchor={clip.anchor} quote={clip.quote} frames={frames} onPlay={onPlay} onRemove={() => setClip(undefined)} />}
      <textarea ref={box} className="kx-mv-compose-text" aria-label="Note" rows={3} placeholder={clip ? "What do you notice here?" : "Write what you notice. Select a stretch of the timeline or transcript and press Q to quote it here."} value={comment} onChange={e => setComment(e.target.value)} onKeyDown={e => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); }
          if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (!comment.trim() && !clip) close(false); else e.currentTarget.blur(); }
      }} />
      <div className="kx-mv-compose-foot">
        <label className="kx-mv-check" title="Pause the video while you write, and play on when you save"><input type="checkbox" checked={pauseWhileWriting} onChange={e => onPauseWhileWriting(e.target.checked)} />Pause while writing</label>
        <span className="kx-mv-push" />
        <button className="kx-mv-btn primary sm" disabled={busy} onClick={save}>Save<kbd>⌘↩</kbd></button>
      </div>
      {error && <p role="alert" className="kx-mv-error">{error}</p>}
    </>}
  </div>
  <div className="kx-mv-notes-head"><span>{notes.length ? `${notes.length} note${notes.length === 1 ? "" : "s"}` : "Notes"}</span><span className="kx-mv-push" />{notes.length > 1 && <span className="kx-mv-quiet">In time order</span>}</div>
  {removed && <div className="kx-mv-undo" role="status">Note deleted<button className="kx-mv-btn sm accent" onClick={() => { const a = removed; setRemoved(undefined); void run(() => onSave(a)); }}>Undo</button></div>}
  <div ref={list}>
    {notes.map(a => {
        const end = a.anchor.end ?? a.anchor.start + 2, now = time >= a.anchor.start && time < end + 0.25, clipped = !!a.text || a.anchor.end !== undefined;
        return <article key={a.id} className="kx-mv-note" data-note={a.id} data-now={now || undefined} data-hot={hot === a.id || undefined} tabIndex={0} onClick={e => { if (!(e.target as HTMLElement).closest("button")) onSeek(a.anchor.start); }} onPointerEnter={() => onHot?.(a.id)} onPointerLeave={() => onHot?.(undefined)}>
          <div className="kx-mv-note-head">
            {!clipped && <button className="kx-mv-chip" title="Go to this moment" onClick={() => onSeek(a.anchor.start)}><Icon name="play" size={8} />{formatTime(a.anchor.start)}</button>}
            <span>{when(a.updatedAt || a.createdAt)}</span>
            <span className="kx-mv-note-actions">
              <button className="kx-mv-btn icon sm" disabled={busy} title="Edit" aria-label="Edit note" onClick={() => edit(a)}><Icon name="pen" size={12} /></button>
              <button className="kx-mv-btn icon sm" disabled={busy} title={copied === a.id ? "Link copied" : "Copy link"} aria-label="Copy link" onClick={() => void run(async () => { await onCopy(a); setCopied(a.id); window.setTimeout(() => setCopied(c => (c === a.id ? undefined : c)), 1500); })}><Icon name={copied === a.id ? "check" : "link"} size={12} /></button>
              <button className="kx-mv-btn icon sm" disabled={busy} title="Delete" aria-label="Delete note" onClick={() => remove(a)}><Icon name="trash" size={12} /></button>
            </span>
          </div>
          {clipped && <Clip anchor={a.anchor} quote={a.text} frames={frames} onPlay={onPlay} />}
          {a.comment && <p className="kx-mv-note-text">{a.comment}</p>}
        </article>;
    })}
    {!notes.length && !open && <p className="kx-mv-empty">No notes yet. Press <kbd>N</kbd> to write one at the current moment, or select a stretch and press <kbd>Q</kbd> to quote it.</p>}
  </div>
  {error && !open && <p role="alert" className="kx-mv-error">{error}</p>}
 </section>;
}
