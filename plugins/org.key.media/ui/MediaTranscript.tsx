// The transcript under the video: it follows playback until you scroll it ("Back to 0:05" brings
// it back), selecting words selects that stretch of the video, each line quotes into the note,
// a dot marks lines that have a note. Search highlights matches and fades the rest. Rows are
// built once per transcript; the current line is marked on the DOM, not by re-rendering.
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { Waiting } from "../../../apps/key-office/apps/key/src/renderer/motion";
import { activeCue } from "./media-transcript";
import { formatTime } from "./media-video";
import type { Cue } from "./media-types";
import type { Selection } from "./MediaVideoViewer";

const HEIGHT_KEY = "key.media.transcriptHeight";

/** Transcribe, when Transcription is on: runs until the transcript is kept; cancel stops it. */
export interface TranscribeOffer {
    run(): Promise<void>;
    cancel(): void;
}

export function MediaTranscript({ cues, time, selection, noted = [], drawer, onSeek, onSelect, onQuote, onOpenNote, onImport, transcribe, cannotTranscribe }: {
    cues: Cue[];
    time: number;
    selection?: Selection;
    /** Notes' stretches, to dot the lines they cover. */
    noted?: { id: string; start: number; end?: number }[];
    /** Under the video in a reader: resizable and collapsible. */
    drawer?: boolean;
    onSeek: (t: number) => void;
    onSelect?: (s: Selection) => void;
    onQuote?: (s: Selection) => void;
    onOpenNote?: (id: string) => void;
    onImport?: (file: File) => void;
    transcribe?: TranscribeOffer;
    /** Why this source cannot be transcribed (an online video without captions). */
    cannotTranscribe?: string;
}) {
    const list = useRef<HTMLDivElement>(null), root = useRef<HTMLElement>(null);
    const [follow, setFollow] = useState(true), [query, setQuery] = useState(""), [closed, setClosed] = useState(false);
    const [height, setHeight] = useState(() => Number(globalThis.localStorage?.getItem(HEIGHT_KEY)) || 0);
    const active = activeCue(cues, time);
    const q = query.trim().toLowerCase();
    const noteFor = (c: Cue) => noted.find(n => n.start < c.end && (n.end ?? n.start + 0.1) > c.start);
    const hits = useMemo(() => (q ? cues.filter(c => c.text.toLowerCase().includes(q)).length : 0), [cues, q]);
    const rows = useMemo(() => cues.map((c, i) => {
        const note = noteFor(c), match = !!q && c.text.toLowerCase().includes(q);
        const text = match ? c.text.split(new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "i")).map((part, j) => (j % 2 ? <mark key={j}>{part}</mark> : part)) : c.text;
        return <div key={i} className="kx-mv-cue" data-cue={i} data-noted={!!note || undefined} data-dim={(q && !match) || undefined}>
          <button className="kx-mv-cue-dot" tabIndex={note ? 0 : -1} aria-hidden={!note || undefined} aria-label={note ? "Open the note on this line" : undefined} onClick={() => note && onOpenNote?.(note.id)} />
          <button className="kx-mv-cue-time" aria-label={`Seek to ${formatTime(c.start)}`} onClick={() => { if (!window.getSelection()?.toString()) { setFollow(true); onSeek(c.start); } }}>{formatTime(c.start)}</button>
          <span className="kx-mv-cue-text">{text}</span>
          {onQuote && <button className="kx-mv-cue-quote" title="Quote this line in the note" aria-label={`Quote caption ${i + 1}`} onClick={() => onQuote({ start: c.start, end: c.end, text: c.text })}><Icon name="quote" size={12} /></button>}
        </div>;
    }), [cues, noted, q]);
    // The current line and the lines before it, set on the rows themselves.
    useEffect(() => {
        const el = list.current; if (!el) return;
        el.querySelectorAll<HTMLElement>(".kx-mv-cue").forEach(row => { const i = Number(row.dataset.cue); row.toggleAttribute("aria-current", i === active); row.toggleAttribute("data-past", i < active); });
        if (!follow || active < 0) return;
        const row = el.querySelector<HTMLElement>(`[data-cue="${active}"]`); if (!row) return;
        const r = row.getBoundingClientRect(), box = el.getBoundingClientRect();
        if (r.top < box.top + 8 || r.bottom > box.bottom - 8) el.scrollTo?.({ top: el.scrollTop + r.top - box.top - 40, behavior: "smooth" });
    }, [active, follow, rows]);
    useEffect(() => {
        list.current?.querySelectorAll<HTMLElement>(".kx-mv-cue").forEach(row => { const c = cues[Number(row.dataset.cue)]; row.toggleAttribute("data-selected", !!selection && !!c && c.start < selection.end - 0.05 && c.end > selection.start + 0.05); });
    }, [selection, rows]);
    const selectWords = () => {
        const s = window.getSelection(); if (!s || s.isCollapsed || !s.rangeCount || !onSelect) return;
        const range = s.getRangeAt(0); if (!list.current?.contains(range.commonAncestorContainer)) return;
        const row = (n: Node) => (n.nodeType === Node.ELEMENT_NODE ? n as Element : n.parentElement)?.closest<HTMLElement>("[data-cue]");
        const a = row(range.startContainer), b = row(range.endContainer); if (!a || !b) return;
        const from = Math.min(Number(a.dataset.cue), Number(b.dataset.cue)), to = Math.max(Number(a.dataset.cue), Number(b.dataset.cue));
        const text = s.toString().trim().replace(/\s+/g, " "); if (!text) return;
        onSelect({ start: cues[from].start, end: Math.max(...cues.slice(from, to + 1).map(c => c.end)), text });
    };
    const resize = (e: React.PointerEvent<HTMLDivElement>) => {
        const main = root.current?.parentElement?.getBoundingClientRect(); if (!main) return;
        const grip = e.currentTarget; grip.setPointerCapture?.(e.pointerId);
        const moveTo = (ev: PointerEvent) => { const h = Math.max(36, Math.min(main.height - 200, main.bottom - ev.clientY)); setClosed(h < 60); setHeight(h); };
        const end = () => { grip.removeEventListener("pointermove", moveTo); setHeight(h => { globalThis.localStorage?.setItem(HEIGHT_KEY, String(Math.round(h))); return h; }); };
        grip.addEventListener("pointermove", moveTo); grip.addEventListener("pointerup", end, { once: true });
    };
    const [transcribing, setTranscribing] = useState(false);
    const runTranscribe = () => { if (!transcribe || transcribing) return; setTranscribing(true); void transcribe.run().finally(() => setTranscribing(false)); };
    const transcriber = transcribe && (transcribing
        ? <span className="kx-mv-transcribing" role="status"><Waiting size={12} />Transcribing on this Mac…<button className="kx-mv-btn sm" onClick={() => transcribe.cancel()}>Stop</button></span>
        : <button className="kx-mv-btn sm accent" title="Recognise the speech in this file on this Mac" onClick={runTranscribe}>Transcribe</button>);
    const importer = onImport && <label className="kx-mv-btn sm kx-media-caption-import" title="Import a WebVTT or SRT transcript">Import captions…<input type="file" accept=".vtt,.srt,text/vtt" onChange={e => { const f = e.currentTarget.files?.[0]; if (f) onImport(f); e.currentTarget.value = ""; }} /></label>;
    return <section className="kx-mv-transcript" aria-label="Transcript" ref={root} data-drawer={drawer || undefined} data-closed={closed || undefined} style={drawer && height && !closed ? { height } : undefined}>
  {drawer && <div className="kx-mv-grip" onPointerDown={resize} title="Drag to resize" aria-hidden="true" />}
  <div className="kx-mv-transcript-head">
    <button className="kx-mv-section-toggle" aria-expanded={!closed} onClick={() => setClosed(c => !c)}><Icon name="chevronDown" size={10} />Transcript</button>
    {cues.length > 0 && <span className="kx-mv-quiet">{cues.length} lines</span>}
    <span className="kx-mv-push" />
    {!follow && active >= 0 && <button className="kx-mv-btn sm accent" onClick={() => setFollow(true)}>Back to {formatTime(time)}</button>}
    {cues.length > 0 && <label className="kx-mv-search"><Icon name="search" size={12} /><input placeholder="Search transcript" aria-label="Search transcript" value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => {
        if (e.key === "Escape") { setQuery(""); e.currentTarget.blur(); }
        if (e.key === "Enter") { const next = cues.findIndex((c, i) => i > active && c.text.toLowerCase().includes(q)), first = cues.findIndex(c => c.text.toLowerCase().includes(q)), i = next >= 0 ? next : first; if (i >= 0) onSeek(cues[i].start); }
    }} />{q && <span className="kx-mv-quiet">{hits}</span>}</label>}
    {cues.length > 0 && importer}
  </div>
  <div className="kx-mv-cues" ref={list} onMouseUp={selectWords} onWheel={() => setFollow(false)} onTouchMove={() => setFollow(false)}>
    {rows}
    {!cues.length && <div className="kx-mv-empty"><p>{transcribe ? "No transcript yet. Transcribe the speech on this Mac, or import a WebVTT or SRT file, to read along, search and quote." : cannotTranscribe ? `${cannotTranscribe} Import a WebVTT or SRT file to read along, search and quote.` : "No transcript yet. Import a WebVTT or SRT file to read along, search and quote."}</p>{transcriber}{importer}</div>}
  </div>
 </section>;
}
