import React, { useEffect, useRef, useState } from "react";
import { activeCue, cueRange, TRANSCRIPT_PAGE } from "./media-transcript";
import { formatTime } from "./media-video";
import type { Cue, TimeAnchor } from "./media-types";
export function MediaTranscript({ cues, time, onSeek, onAnnotate }: {
    cues: Cue[];
    time: number;
    onSeek: (a: TimeAnchor) => void;
    onAnnotate: (a: TimeAnchor, text: string) => void;
}) {
    const [follow, setFollow] = useState(true), [page, setPage] = useState(0), root = useRef<HTMLElement>(null), active = activeCue(cues, time);
    useEffect(() => { if (follow && active >= 0)
        setPage(Math.floor(active / TRANSCRIPT_PAGE)); }, [active, follow]);
    useEffect(() => { if (follow)
        root.current?.querySelector('[aria-current="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [active, page, follow]);
    return <section className="kx-media kx-media-transcript" aria-label="Transcript" ref={root}>
 <div className="kx-media-toolbar"><h3>Transcript</h3><label><input type="checkbox" checked={follow} onChange={e => setFollow(e.target.checked)}/> Follow playback</label></div>
 <div className="kx-media-cues" onMouseUp={() => { const selection = window.getSelection(); if (!selection || selection.isCollapsed || !selection.rangeCount)
        return; const range = selection.getRangeAt(0); if (!root.current?.contains(range.commonAncestorContainer))
        return; const cue = (n: Node) => (n.nodeType === Node.ELEMENT_NODE ? n as Element : n.parentElement)?.closest<HTMLElement>('[data-cue]'); const a = cue(range.startContainer), b = cue(range.endContainer); if (!a || !b)
        return; const anchor = cueRange(cues, Number(a.dataset.cue), Number(b.dataset.cue)); const text = selection.toString().trim(); if (anchor && text)
        onAnnotate(anchor, text); }}>
 {cues.slice(page * TRANSCRIPT_PAGE, (page + 1) * TRANSCRIPT_PAGE).map((c, i) => { const index = page * TRANSCRIPT_PAGE + i; return <div key={index} data-cue={index} aria-current={index === active ? "true" : undefined}><button aria-label={`Seek to ${formatTime(c.start)}`} onClick={() => { if (!window.getSelection()?.toString())
        onSeek({ kind: "time", start: c.start, end: c.end }); }}>{formatTime(c.start)}</button><span>{c.text}</span><button aria-label={`Annotate caption ${index + 1}`} onClick={() => onAnnotate({ kind: "time", start: c.start, end: c.end }, c.text)}>Annotate</button></div>; })}
 {!cues.length && <p>No captions are stored. Import a WebVTT or SRT transcript when available.</p>}
 </div><nav className="kx-media-toolbar" aria-label="Transcript pages"><button disabled={page === 0} onClick={() => { setFollow(false); setPage(p => p - 1); }}>Earlier captions</button><span>{cues.length ? `${page * TRANSCRIPT_PAGE + 1}–${Math.min(cues.length, (page + 1) * TRANSCRIPT_PAGE)} of ${cues.length}` : "0 captions"}</span><button disabled={(page + 1) * TRANSCRIPT_PAGE >= cues.length} onClick={() => { setFollow(false); setPage(p => p + 1); }}>Later captions</button></nav>
 </section>;
}
