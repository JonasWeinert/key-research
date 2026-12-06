// A video source as a reader, like a PDF: the video is the main view (picture, filmstrip
// timeline, controls, the transcript under it) and a side panel holds its notes and, when the
// source page hands it over, its details. In a narrow pane the panel goes under the video.
import React, { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Cue, Media, MediaAnnotation, TimeAnchor } from "./media-types";
import type { Playback } from "./media-video";
import { MediaVideoViewer, type PlayerApi, type Selection } from "./MediaVideoViewer";
import { MediaTranscript, type TranscribeOffer } from "./MediaTranscript";
import { MediaNotes, type NoteRequest } from "./MediaNotes";
import { FrameGrabber } from "./media-frames";
import { activeCue } from "./media-transcript";

const PANEL_KEY = "key.media.panelOpen", PAUSE_KEY = "key.media.pauseWhileWriting";
const stored = (key: string, fallback: boolean) => { const v = globalThis.localStorage?.getItem(key); return v === null || v === undefined ? fallback : v === "1"; };
const store = (key: string, on: boolean) => globalThis.localStorage?.setItem(key, on ? "1" : "0");
/** The words said in a stretch. */
export const wordsIn = (cues: Cue[], start: number, end: number) => cues.filter(c => c.start < end - 0.05 && c.end > start + 0.05).map(c => c.text).join(" ");

export function MediaVideoReader({ sourceId, title, playback, media, annotations, seek, details, onSave, onDelete, onCopy, onCopyAnchor, onImport, transcribe, cannotTranscribe }: {
    sourceId: string;
    title: string;
    playback: Playback;
    media: Media;
    annotations: MediaAnnotation[];
    seek?: TimeAnchor;
    /** The source page, shown as the panel's Details. */
    details?: ReactNode;
    onSave: (a: MediaAnnotation) => Promise<void>;
    onDelete: (id: string) => Promise<void>;
    onCopy: (a: MediaAnnotation) => Promise<void>;
    onCopyAnchor: (a: TimeAnchor) => Promise<void>;
    onImport: (file: File) => void;
    /** Transcribe the file's speech (org.key.transcribe), when it is on and the source has a file. */
    /** Why there is no Transcribe (an online video without captions), when the transcriber is on. */
    cannotTranscribe?: string;
    transcribe?: TranscribeOffer;
}) {
    const cues = media.captions;
    const api = useRef<PlayerApi | undefined>(undefined), wasPlaying = useRef(false), side = useRef<HTMLElement>(null);
    const [time, setTime] = useState(0), [selection, setSelection] = useState<Selection>(), [request, setRequest] = useState<NoteRequest>(), [hot, setHot] = useState<string>();
    const [tab, setTab] = useState<"notes" | "details">("notes"), [panel, setPanel] = useState(() => stored(PANEL_KEY, true)), [writing, setWriting] = useState(false), [pause, setPause] = useState(() => stored(PAUSE_KEY, true));
    const frames = useMemo(() => (playback.mode === "video" && typeof document !== "undefined" ? new FrameGrabber(playback.url) : undefined), [playback.mode, playback.url]);
    useEffect(() => () => frames?.dispose(), [frames]);
    const notes = annotations.filter(a => a.anchor?.kind === "time");
    const markers = notes.map(a => ({ id: a.id, start: (a.anchor as TimeAnchor).start, end: (a.anchor as TimeAnchor).end, label: a.comment || a.text || "Note" }));
    const showNotes = () => { setTab("notes"); if (!panel) { setPanel(true); store(PANEL_KEY, true); } };
    const ask = (at: number, clip?: NoteRequest["clip"]) => { showNotes(); setRequest(r => ({ seq: (r?.seq ?? 0) + 1, at, clip })); };
    const quote = (s?: Selection) => {
        const pick = s ?? selection;
        if (pick) { setSelection(undefined); window.getSelection()?.removeAllRanges(); return ask(pick.start, { anchor: { kind: "time", start: pick.start, end: pick.end }, quote: pick.text || wordsIn(cues, pick.start, pick.end) }); }
        const t = api.current?.time() ?? time, c = cues[activeCue(cues, t)];
        ask(t, c ? { anchor: { kind: "time", start: c.start, end: c.end }, quote: c.text } : { anchor: { kind: "time", start: Math.floor(t) }, quote: "" });
    };
    const reveal = (id: string) => {
        const a = notes.find(n => n.id === id); if (!a) return;
        showNotes(); api.current?.seek((a.anchor as TimeAnchor).start); setHot(id);
        window.setTimeout(() => side.current?.querySelector(`[data-note="${id.replace(/["\\]/g, "")}"]`)?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }), 0);
        window.setTimeout(() => setHot(h => (h === id ? undefined : h)), 1200);
    };
    const onWriting = (open: boolean) => {
        if (open) { wasPlaying.current = !!api.current && !api.current.paused(); if (pause && wasPlaying.current) { api.current!.pause(); setWriting(true); } return; }
        setWriting(false);
        if (pause && wasPlaying.current) api.current?.play();
        wasPlaying.current = false;
    };
    const togglePanel = () => setPanel(p => { store(PANEL_KEY, !p); return !p; });
    return <div className="kx-mv-frame"><div className="kx-mv" data-panel={panel || undefined}>
  <div className="kx-mv-main">
    <MediaVideoViewer playback={playback} title={title} seek={seek} duration={media.duration} cues={cues} markers={markers} hot={hot} onHot={setHot} onMarker={reveal}
      selection={selection} onSelection={setSelection} onTime={setTime} onNote={t => ask(t)} onQuote={() => quote()} onCopyLink={s => void onCopyAnchor({ kind: "time", start: s.start, end: s.end })}
      writing={writing} apiRef={api} frames={frames} panel={{ open: panel, toggle: togglePanel }} />
    <MediaTranscript drawer cues={cues} time={time} selection={selection} noted={markers} onSeek={t => api.current?.seek(t)} onSelect={s => { setSelection(s); if (api.current?.paused()) api.current.seek(s.start); }} onQuote={quote} onOpenNote={reveal} onImport={onImport} transcribe={transcribe} cannotTranscribe={cannotTranscribe} />
  </div>
  {panel && <aside className="kx-mv-side" ref={side} aria-label="Notes and details">
    {details && <div className="kx-mv-tabs" role="tablist" aria-label="Panel">
      <button role="tab" aria-selected={tab === "notes"} onClick={() => setTab("notes")}>Notes{notes.length > 0 && <span>{notes.length}</span>}</button>
      <button role="tab" aria-selected={tab === "details"} onClick={() => setTab("details")}>Details</button>
    </div>}
    <div className="kx-mv-pane" hidden={tab !== "notes"}>
      <MediaNotes sourceId={sourceId} annotations={notes} time={time} request={request} frames={frames} hot={hot} onHot={setHot} onSeek={t => api.current?.seek(t)} onPlay={a => (a.end !== undefined ? api.current?.playRange(a.start, a.end) : api.current?.seek(a.start))}
        onSave={onSave} onDelete={onDelete} onCopy={onCopy} onWriting={onWriting} pauseWhileWriting={pause} onPauseWhileWriting={on => { setPause(on); store(PAUSE_KEY, on); }} />
    </div>
    {details && <div className="kx-mv-pane kx-mv-details" hidden={tab !== "details"}>{details}</div>}
  </aside>}
 </div></div>;
}
