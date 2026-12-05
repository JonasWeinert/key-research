// The video's main view: the picture as large as the pane allows, a filmstrip timeline under it
// (note marks above; click to seek, drag to select a stretch, handles to trim, the band to move
// it), and one row of controls that turns into the selection's actions while there is one.
import { registerSurfaceCommands } from "../../../apps/key-office/apps/key/src/renderer/commands/surface-commands";
import React, { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject, type PointerEvent as ReactPointerEvent } from "react";
import { OverflowItem, OverflowToolbar } from "@key/design-system/overflow";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { embedCommand, embedDuration, embedTime, formatTime, rangeLabel, safePlayback, videoKey } from "./media-video";
import type { Playback } from "./media-video";
import type { Cue, TimeAnchor } from "./media-types";
import { activeCue } from "./media-transcript";
import type { FrameGrabber } from "./media-frames";
import "./media.css";

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

/** A selected stretch; `text` is the transcript words when it was selected there. */
export type Selection = { start: number; end: number; text?: string };
export interface Marker { id: string; start: number; end?: number; label: string }
export interface PlayerApi { play(): void; pause(): void; paused(): boolean; seek(t: number): void; time(): number; playRange(start: number, end: number): void }

/** Glyphs the shell set has no equivalent for. */
const Glyph = ({ d, size = 16 }: { d: string; size?: number }) => <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
const SKIP_BACK = "M3 8a5 5 0 1 0 1.5-3.5M3 2.5v2.5h2.5", SKIP_FWD = "M13 8a5 5 0 1 1-1.5-3.5M13 2.5v2.5h-2.5";
const SOUND = "M2.5 6v4h2.5l3.5 3V3L5 6zM11 5.5a3.5 3.5 0 0 1 0 5", MUTED = "M2.5 6v4h2.5l3.5 3V3L5 6zM11 6l3 4M14 6l-3 4";
const CAPTIONS = "M3.5 3h9a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM7 6.6a1.8 1.8 0 1 0 0 2.8M12 6.6a1.8 1.8 0 1 0 0 2.8";
const PIP = "M3 3h10a1.5 1.5 0 0 1 1.5 1.5v7A1.5 1.5 0 0 1 13 13H3a1.5 1.5 0 0 1-1.5-1.5v-7A1.5 1.5 0 0 1 3 3zM8.5 8.5h4v3h-4z";
const LOOP = "M3 8a5 5 0 0 1 8.5-3.5L13 6M13 2.5V6H9.5M13 8a5 5 0 0 1-8.5 3.5L3 10M3 13.5V10h3.5";
const Skip = ({ back }: { back?: boolean }) => <span className="kx-mv-skip"><Glyph d={back ? SKIP_BACK : SKIP_FWD} /><b>5</b></span>;

export function MediaVideoViewer({ playback, title, seek, duration, cues = [], markers = [], hot, onHot, onMarker, selection, onSelection, onTime, onDuration, onNote, onQuote, onCopyLink, writing, apiRef, frames, panel }: {
    playback: Playback;
    title: string;
    seek?: TimeAnchor;
    /** The stored length, for embedded players before they report theirs. */
    duration?: number;
    cues?: Cue[];
    markers?: Marker[];
    hot?: string;
    onHot?: (id?: string) => void;
    onMarker?: (id: string) => void;
    selection?: Selection;
    onSelection?: (s?: Selection) => void;
    onTime?: (time: number) => void;
    onDuration?: (d: number) => void;
    /** A note at this moment. */
    onNote?: (time: number) => void;
    /** Quote the selection (or the line being said) in the open note. */
    onQuote?: () => void;
    onCopyLink?: (s: Selection) => void;
    /** The note box is open and has paused the video. */
    writing?: boolean;
    apiRef?: MutableRefObject<PlayerApi | undefined>;
    frames?: FrameGrabber;
    /** The side panel's toggle, when the reader has one. */
    panel?: { open: boolean; toggle: () => void };
}) {
    const safe = safePlayback(playback);
    const video = useRef<HTMLVideoElement>(null), frame = useRef<HTMLIFrameElement>(null), root = useRef<HTMLElement>(null), player = useRef<HTMLDivElement>(null), head = useRef<HTMLDivElement>(null);
    const pausedRef = useRef(true), timeRef = useRef(0), playUntil = useRef<number | undefined>(undefined), loopRef = useRef(false), selRef = useRef(selection);
    const [time, setTime] = useState(0), [paused, setPaused] = useState(true), [error, setError] = useState(""), [speed, setSpeed] = useState(1), [muted, setMuted] = useState(false), [cc, setCc] = useState(false), [loop, setLoop] = useState(false), [ownDuration, setOwnDuration] = useState<number>(), [osd, setOsd] = useState("");
    const d = ownDuration || duration || 0;
    selRef.current = selection;
    const send = (action: "listen" | "play" | "pause" | "seek" | "speed", value?: number) => {
        if (action === "play") { pausedRef.current = false; setPaused(false); }
        if (action === "pause") { pausedRef.current = true; setPaused(true); }
        if (safe?.mode === "embed") frame.current?.contentWindow?.postMessage(JSON.stringify(embedCommand(safe.url, action, value)), new URL(safe.url).origin);
    };
    const flash = (text: string) => { setOsd(text); window.setTimeout(() => setOsd(o => (o === text ? "" : o)), 900); };
    const report = (t: number) => { timeRef.current = t; setTime(t); onTime?.(t); };
    const api: PlayerApi = {
        play: () => { const v = video.current; if (v) void v.play().catch(e => setError(String(e))); else send("play"); },
        pause: () => { const v = video.current; if (v) v.pause(); else send("pause"); },
        paused: () => video.current ? video.current.paused : pausedRef.current,
        time: () => video.current?.currentTime ?? timeRef.current,
        seek: (t: number) => {
            const v = video.current, max = d || Infinity, to = Math.max(0, Math.min(max, t));
            if (v) v.currentTime = to; else send("seek", to);
            report(to); placeHead(to);
        },
        playRange: (start: number, end: number) => { api.seek(start); playUntil.current = end; api.play(); },
    };
    if (apiRef) apiRef.current = api;
    const placeHead = (t: number) => { if (head.current && d) head.current.style.left = `${Math.min(100, (t / d) * 100)}%`; };
    const changeSpeed = (n: number) => { setSpeed(n); if (safe?.mode === "embed") send("speed", n); else if (video.current) video.current.playbackRate = n; };
    const toggle = () => {
        if (!api.paused()) return api.pause();
        const s = selRef.current, t = api.time();
        playUntil.current = s && t >= s.start && t < s.end ? s.end : undefined;
        api.play();
    };
    const togglePanel = useRef(panel?.toggle); togglePanel.current = panel?.toggle;
    // An embedded player reports time (and length) by message, only from its own frame and origin.
    useEffect(() => { if (safe?.mode !== "embed") return; const receive = (e: MessageEvent) => {
        if (e.source !== frame.current?.contentWindow || e.origin !== new URL(safe.url).origin) return;
        const t = embedTime(e.data), len = embedDuration(e.data);
        if (len !== undefined) { setOwnDuration(len); onDuration?.(len); }
        if (t !== undefined) { report(t); placeHead(t); stopAtEnd(t); }
    }; window.addEventListener("message", receive); return () => window.removeEventListener("message", receive); }, [playback.url, onTime]);
    const stopAtEnd = (t: number) => {
        const until = playUntil.current;
        if (until === undefined || t < until - 0.04) return;
        const s = selRef.current;
        if (loopRef.current && s) api.seek(s.start); else { playUntil.current = undefined; api.pause(); }
    };
    useEffect(() => { if (seek && safe?.mode === "embed") send("seek", seek.start); }, [seek, playback.url]);
    useEffect(() => { setError(""); setTime(0); setOwnDuration(undefined); playUntil.current = undefined; }, [playback.url]);
    useEffect(() => { const v = video.current; if (!v || !seek) return; const apply = () => { v.currentTime = seek.start; v.pause(); }; if (v.readyState > 0) apply(); else v.addEventListener("loadedmetadata", apply, { once: true }); return () => v.removeEventListener("loadedmetadata", apply); }, [seek, playback.url]);
    // The playhead follows every frame while playing; the labels follow the 4 Hz time updates.
    useEffect(() => { const v = video.current; if (!v || paused) return; let id = 0; const step = () => { placeHead(v.currentTime); stopAtEnd(v.currentTime); id = requestAnimationFrame(step); }; id = requestAnimationFrame(step); return () => cancelAnimationFrame(id); }, [paused, d]);
    useLayoutEffect(() => placeHead(time), [d]);
    useEffect(() => { loopRef.current = loop; }, [loop]);
    useEffect(() => { if (!selection) setLoop(false); }, [selection]);

    const markIn = () => { const t = api.time(), s = selRef.current; onSelection?.(s && t < s.end - 0.5 ? { start: t, end: s.end } : { start: t, end: Math.min(d || t + 2, t + 2) }); flash(`Start ${formatTime(t)}`); };
    const markOut = () => { const t = api.time(), s = selRef.current, start = s ? s.start : Math.max(0, t - 2); if (t > start + 0.3) { onSelection?.({ start, end: t }); flash(`End ${formatTime(t)}`); } };
    useEffect(() => {
        const actions = [
            { id: "media.video.playPause", title: "Play or pause", keys: ["Space", "k"], run: toggle },
            { id: "media.video.annotate", title: "Note at this moment", keys: ["n"], enabled: () => !!onNote, run: () => onNote?.(api.time()) },
            { id: "media.video.quote", title: "Quote the selection in the note", keys: ["q"], enabled: () => !!onQuote, run: () => onQuote?.() },
            { id: "media.video.markIn", title: "Set the selection's start", keys: ["i"], enabled: () => !!onSelection && !!d, run: markIn },
            { id: "media.video.markOut", title: "Set the selection's end", keys: ["o"], enabled: () => !!onSelection && !!d, run: markOut },
            { id: "media.video.playSelection", title: "Play the selection", keys: ["p"], enabled: () => !!selRef.current, run: () => { const s = selRef.current; if (s) api.playRange(s.start, s.end); } },
            { id: "media.video.clearSelection", title: "Clear the selection", keys: ["Escape"], enabled: () => !!selRef.current, run: () => onSelection?.(undefined) },
            { id: "media.video.captions", title: "Show or hide captions", keys: ["c"], enabled: () => safe?.mode === "video" && cues.length > 0, run: () => setCc(c => !c) },
            { id: "media.video.mute", title: "Mute or unmute", keys: ["m"], enabled: () => safe?.mode === "video", run: () => setMuted(m => !m) },
            { id: "media.video.fullscreen", title: "Full screen", keys: ["f"], run: () => void player.current?.requestFullscreen?.() },
            { id: "media.video.panel", title: "Show or hide the notes panel", keys: ["Alt+Mod+i"], enabled: () => !!togglePanel.current, run: () => togglePanel.current?.() },
            ...([["backward", "Seek back five seconds", "ArrowLeft"], ["forward", "Seek forward five seconds", "ArrowRight"], ["backwardTen", "Seek back ten seconds", "j"], ["forwardTen", "Seek forward ten seconds", "l"], ["start", "Go to beginning", "Home"], ["end", "Go to end", "End"]] as const).map(([id, title, key]) => ({
                id: `media.video.${id}`, title, keys: [key], run: () => { const next = videoKey(key, api.time(), d || Infinity, api.paused()); if (next?.time !== undefined) api.seek(next.time); },
            })),
        ];
        if (root.current) return registerSurfaceCommands("media.video", root.current, actions.map(s => ({ ...s, category: "Media", keys: { mac: s.keys, windows: s.keys, linux: s.keys } })));
    }, [playback.url, onNote, onQuote, onSelection, d, cues.length]);
    useEffect(() => { if (video.current) video.current.muted = muted; }, [muted]);

    if (!safe) return <p role="alert">This video address is not supported.</p>;
    const caption = cc ? cues[activeCue(cues, time)]?.text : undefined;
    return <section className="kx-mv-viewer" aria-label="Video reader" ref={root} tabIndex={-1} onKeyDown={e => {
        if (e.defaultPrevented || e.target !== e.currentTarget && (e.target as HTMLElement).tagName !== "VIDEO") return;
        const next = videoKey(e.key, api.time(), d || Infinity, api.paused()); if (!next) return;
        e.preventDefault(); if (next.time !== undefined) api.seek(next.time); if (next.paused !== undefined) toggle();
    }}>
  <div className="kx-mv-stage">
    <div className="kx-mv-player" ref={player} data-paused={paused || undefined} data-embed={safe.mode === "embed" || undefined}>
      {safe.mode === "embed"
        ? <iframe ref={frame} src={safe.url + (safe.url.includes("youtube") ? "?enablejsapi=1" : "")} title={title} onLoad={() => { send("listen"); if (seek) send("seek", seek.start); }} sandbox="allow-scripts allow-same-origin allow-presentation" allow="fullscreen; encrypted-media; picture-in-picture" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
        : <>
          <video ref={video} src={safe.url} aria-label={title} preload="metadata" tabIndex={0} onClick={toggle} onPlay={() => setPaused(false)} onPause={() => setPaused(true)} onEnded={() => setPaused(true)}
            onError={() => setError("This video cannot be played here. Its codec may not be supported.")}
            onLoadedMetadata={e => { const len = e.currentTarget.duration; if (Number.isFinite(len)) { setOwnDuration(len); onDuration?.(len); } }}
            onTimeUpdate={e => report(e.currentTarget.currentTime)} />
          <button className="kx-mv-big" aria-label="Play" tabIndex={-1} onClick={toggle}><span><Icon name="play" size={22} /></span></button>
          {caption && <div className="kx-mv-caption">{caption}</div>}
        </>}
      <div className="kx-mv-osd" data-on={!!osd || undefined} aria-hidden="true">{osd}</div>
      {writing && paused && <div className="kx-mv-pill"><Icon name="pause" size={10} />Paused while you write</div>}
    </div>
  </div>
  <div className="kx-mv-deck">
    <Timeline duration={d} time={time} head={head} selection={selection} markers={markers} hot={hot} frames={safe.mode === "video" ? frames : undefined}
      onSeek={t => { onSelection?.(undefined); api.seek(t); }} onSelection={onSelection ? (s, done) => { onSelection(s); if (s && done) api.seek(s.start); } : undefined} onMarker={onMarker} onHot={onHot} />
    <OverflowToolbar label="Video controls" className="kx-mv-transport">
      <OverflowItem id="play" priority={0} label={paused ? "Play" : "Pause"}><button className="kx-mv-btn icon" title={paused ? "Play (Space)" : "Pause (Space)"} aria-label={paused ? "Play" : "Pause"} onClick={toggle}><Icon name={paused ? "play" : "pause"} size={15} /></button></OverflowItem>
      <OverflowItem id="back" priority={2} label="Back five seconds"><button className="kx-mv-btn icon" title="Back 5 seconds (←)" aria-label="Back five seconds" onClick={() => { api.seek(api.time() - 5); flash("− 5 s"); }}><Skip back /></button></OverflowItem>
      <OverflowItem id="forward" priority={2} label="Forward five seconds"><button className="kx-mv-btn icon" title="Forward 5 seconds (→)" aria-label="Forward five seconds" onClick={() => { api.seek(api.time() + 5); flash("+ 5 s"); }}><Skip /></button></OverflowItem>
      <OverflowItem id="time" priority={0} label="Playback time" menu={[]}><span className="kx-mv-time"><output aria-label="Playback time">{formatTime(time)}</output>{d > 0 && <span> / {formatTime(d)}</span>}</span></OverflowItem>
      <OverflowItem id="gap" priority={0} label="" menu={[]} grow minWidth={8}><span /></OverflowItem>
      {selection ? <>
        <OverflowItem id="sel" priority={0} label="Selection" menu={[]}><span className="kx-mv-sel-label">{rangeLabel(selection.start, selection.end)} · {Math.max(1, Math.round(selection.end - selection.start))} s</span></OverflowItem>
        <OverflowItem id="selPlay" priority={3} collapse="icon" label="Play selection" icon={<Icon name="play" size={11} />}><button className="kx-mv-btn sel" title="Play this stretch (P)" onClick={() => api.playRange(selection.start, selection.end)}><Icon name="play" size={10} /><span data-ovf-label>Play</span></button></OverflowItem>
        <OverflowItem id="selLoop" priority={5} collapse="icon" label="Loop selection" icon={<Glyph d={LOOP} size={13} />}><button className="kx-mv-btn sel" aria-pressed={loop} title="Loop this stretch" onClick={() => { const on = !loop; setLoop(on); loopRef.current = on; if (on) api.playRange(selection.start, selection.end); }}><Glyph d={LOOP} size={13} /><span data-ovf-label>Loop</span></button></OverflowItem>
        {onCopyLink && <OverflowItem id="selLink" priority={5} collapse="icon" label="Copy link to selection" icon={<Icon name="link" size={13} />}><button className="kx-mv-btn sel" title="Copy a link to this stretch" onClick={() => onCopyLink(selection)}><Icon name="link" size={13} /><span data-ovf-label>Link</span></button></OverflowItem>}
        {onQuote && <OverflowItem id="selQuote" priority={0} collapse="icon" label="Quote in note" icon={<Icon name="quote" size={13} />}><button className="kx-mv-btn primary" title="Quote in note (Q)" onClick={onQuote}><Icon name="quote" size={12} /><span data-ovf-label>Quote in note</span></button></OverflowItem>}
        <OverflowItem id="selClear" priority={0} label="Clear selection"><button className="kx-mv-btn icon sm" title="Clear selection (Esc)" aria-label="Clear selection" onClick={() => onSelection?.(undefined)}><Icon name="close" size={10} /></button></OverflowItem>
      </> : onNote && <OverflowItem id="note" priority={1} collapse="icon" label="Note at this moment" icon={<Icon name="note" size={13} />}><button className="kx-mv-btn accent" title="Note at this moment (N)" onClick={() => onNote(api.time())}><Icon name="note" size={13} /><span data-ovf-label>Note at {formatTime(time)}</span></button></OverflowItem>}
      <OverflowItem id="speed" priority={4} label="Speed" menu={SPEEDS.map(n => ({ id: `speed-${n}`, label: n === 1 ? "Normal" : `${n}×`, checked: speed === n, onSelect: () => changeSpeed(n), section: "Speed" }))}>
        <label className="kx-mv-speed" title="Playback speed"><select aria-label="Playback speed" value={speed} onChange={e => changeSpeed(Number(e.target.value))}>{SPEEDS.map(n => <option key={n} value={n}>{n}×</option>)}</select></label>
      </OverflowItem>
      {safe.mode === "video" && cues.length > 0 && <OverflowItem id="cc" priority={5} label="Captions" icon={<Glyph d={CAPTIONS} />}><button className="kx-mv-btn icon" aria-pressed={cc} title="Captions (C)" aria-label="Captions" onClick={() => setCc(c => !c)}><Glyph d={CAPTIONS} /></button></OverflowItem>}
      {safe.mode === "video" && <OverflowItem id="mute" priority={3} label={muted ? "Unmute" : "Mute"} icon={<Glyph d={muted ? MUTED : SOUND} />}><button className="kx-mv-btn icon" title="Mute (M)" aria-label={muted ? "Unmute" : "Mute"} onClick={() => setMuted(m => !m)}><Glyph d={muted ? MUTED : SOUND} /></button></OverflowItem>}
      {safe.mode === "video" && "pictureInPictureEnabled" in document && <OverflowItem id="pip" priority={6} label="Picture in picture" icon={<Glyph d={PIP} />}><button className="kx-mv-btn icon" title="Picture in picture" aria-label="Picture in picture" onClick={() => void video.current?.requestPictureInPicture?.().catch(() => {})}><Glyph d={PIP} /></button></OverflowItem>}
      <OverflowItem id="full" priority={2} label="Full screen" icon={<Icon name="expand" size={14} />}><button className="kx-mv-btn icon" title="Full screen (F)" aria-label="Full screen" onClick={() => void player.current?.requestFullscreen?.()}><Icon name="expand" size={14} /></button></OverflowItem>
      {panel && <OverflowItem id="panel" priority={1} label={panel.open ? "Hide notes panel" : "Show notes panel"} icon={<Icon name="panelRight" size={14} />}><button className="kx-mv-btn icon" aria-pressed={panel.open} title={`${panel.open ? "Hide" : "Show"} notes and details (⌥⌘I)`} aria-label={panel.open ? "Hide notes panel" : "Show notes panel"} onClick={panel.toggle}><Icon name="panelRight" size={14} /></button></OverflowItem>}
    </OverflowToolbar>
  </div>
  {error && <p role="alert" className="kx-mv-error">{error}</p>}
 </section>;
}

/** The filmstrip: hover peeks at a frame, click seeks, drag selects, handles trim, the band moves. */
function Timeline({ duration: d, time, head, selection, markers, hot, frames, onSeek, onSelection, onMarker, onHot }: {
    duration: number; time: number; head: MutableRefObject<HTMLDivElement | null>; selection?: Selection; markers: Marker[]; hot?: string; frames?: FrameGrabber;
    onSeek: (t: number) => void; onSelection?: (s: Selection | undefined, done?: boolean) => void; onMarker?: (id: string) => void; onHot?: (id?: string) => void;
}) {
    const strip = useRef<HTMLDivElement>(null), peek = useRef<HTMLCanvasElement>(null), [count, setCount] = useState(0), [hover, setHover] = useState<{ x: number; t: number }>();
    const drag = useRef<{ mode: "new" | "trim" | "move"; edge?: "start" | "end"; t0: number; x0: number; s0?: Selection; moved?: boolean } | undefined>(undefined);
    const pct = (t: number) => `${d ? (Math.max(0, Math.min(d, t)) / d) * 100 : 0}%`;
    const at = (x: number) => { const r = strip.current!.getBoundingClientRect(); return d ? Math.max(0, Math.min(d, ((x - r.left) / r.width) * d)) : 0; };
    useLayoutEffect(() => { const el = strip.current; if (!el || typeof ResizeObserver === "undefined") return; const ro = new ResizeObserver(() => setCount(Math.max(4, Math.round(el.clientWidth / 72)))); ro.observe(el); return () => ro.disconnect(); }, []);
    useEffect(() => { if (!frames || !d || !strip.current) return; strip.current.querySelectorAll<HTMLCanvasElement>("canvas[data-t]").forEach(c => frames.draw(Number(c.dataset.t), c)); }, [frames, d, count]);
    useEffect(() => { if (hover && frames && peek.current && d) frames.peek(hover.t, peek.current); }, [hover?.t, frames, d]);
    const down = (e: ReactPointerEvent<HTMLDivElement>) => {
        if (!d || e.button !== 0) return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        const t = at(e.clientX), edge = (e.target as HTMLElement).dataset.edge as "start" | "end" | undefined;
        drag.current = edge && selection ? { mode: "trim", edge, t0: t, x0: e.clientX, s0: selection } : selection && (e.target as HTMLElement).closest(".kx-mv-band") ? { mode: "move", t0: t, x0: e.clientX, s0: selection } : { mode: "new", t0: t, x0: e.clientX };
    };
    const move = (e: ReactPointerEvent<HTMLDivElement>) => {
        if (!d) return;
        const r = strip.current!.getBoundingClientRect(), t = at(e.clientX);
        setHover({ x: Math.max(0, Math.min(r.width, e.clientX - r.left)), t });
        const g = drag.current; if (!g || !onSelection) return;
        if (g.mode === "trim" && g.s0) { const s = g.edge === "start" ? { start: Math.min(t, g.s0.end - 0.5), end: g.s0.end } : { start: g.s0.start, end: Math.max(t, g.s0.start + 0.5) }; g.moved = true; onSelection(s); }
        else if (g.mode === "move" && g.s0 && Math.abs(e.clientX - g.x0) > 3) { const len = g.s0.end - g.s0.start, start = Math.max(0, Math.min(d - len, g.s0.start + t - g.t0)); g.moved = true; onSelection({ start, end: start + len }); }
        else if (g.mode === "new" && Math.abs(e.clientX - g.x0) > 4) { g.moved = true; onSelection({ start: Math.min(g.t0, t), end: Math.max(g.t0, t) }); }
    };
    const up = (e: ReactPointerEvent<HTMLDivElement>) => {
        const g = drag.current; drag.current = undefined; if (!g) return;
        if (!g.moved) return onSeek(g.mode === "new" ? g.t0 : at(e.clientX));
        if (selection) onSelection?.(selection.end - selection.start < 0.5 ? { start: selection.start, end: Math.min(d, selection.start + 0.5) } : selection, true);
    };
    const thumbs = Array.from({ length: frames ? count : 0 }, (_, i) => ((i + 0.5) / Math.max(1, count)) * d);
    return <div className="kx-mv-timeline" data-empty={!d || undefined} onPointerLeave={() => setHover(undefined)}>
  <div className="kx-mv-lane">{markers.map(m => { const range = m.end !== undefined && m.end - m.start >= 0.5; return <button key={m.id} className="kx-mv-mark" data-point={!range || undefined} data-hot={hot === m.id || undefined} style={{ left: pct(m.start), width: range ? `calc(${pct(m.end! - m.start)})` : undefined }} title={`${rangeLabel(m.start, m.end)} · ${m.label}`} aria-label={`Note at ${rangeLabel(m.start, m.end)}`} onClick={() => onMarker?.(m.id)} onPointerEnter={() => onHot?.(m.id)} onPointerLeave={() => onHot?.(undefined)} />; })}</div>
  <div className="kx-mv-strip" ref={strip} role="slider" aria-label="Timeline: click to seek, drag to select a stretch" aria-valuemin={0} aria-valuemax={Math.round(d)} aria-valuenow={Math.round(time)} aria-valuetext={formatTime(time)} tabIndex={-1} data-selected={!!selection || undefined} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => (drag.current = undefined)}>
    {thumbs.map((t, i) => <canvas key={`${count}-${i}`} data-t={t} width={144} height={81} aria-hidden="true" />)}
    {selection && d > 0 && <>
      <div className="kx-mv-shade" style={{ left: 0, width: pct(selection.start) }} />
      <div className="kx-mv-shade" style={{ left: pct(selection.end), right: 0 }} />
      <div className="kx-mv-band" style={{ left: pct(selection.start), width: pct(selection.end - selection.start) }}><span data-edge="start" /><span data-edge="end" /></div>
    </>}
  </div>
  <div className="kx-mv-head" ref={head} />
  {hover && d > 0 && <>
    <div className="kx-mv-hover" style={{ left: hover.x }} />
    <div className="kx-mv-peek" style={{ left: `clamp(84px, ${hover.x}px, calc(100% - 84px))` }}>{frames && <canvas ref={peek} width={320} height={180} />}<span>{formatTime(hover.t)}</span></div>
  </>}
 </div>;
}
