import { registerSurfaceCommands } from "../../../apps/key-office/apps/key/src/renderer/commands/surface-commands";
import React, { useEffect, useRef, useState } from "react";
import { OverflowItem, OverflowToolbar } from "@key/design-system/overflow";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
import { embedCommand, embedTime, formatTime, safePlayback, videoKey } from "./media-video";
import type { Playback } from "./media-video";
import type { TimeAnchor } from "./media-types";
import "./media.css";
export function MediaVideoViewer({ playback, title, seek, onTime, onAnnotate }: {
    playback: Playback;
    title: string;
    seek?: TimeAnchor;
    onTime?: (time: number) => void;
    onAnnotate?: (a: TimeAnchor) => void;
}) {
    const paused = useRef(true), frame = useRef<HTMLIFrameElement>(null), video = useRef<HTMLVideoElement>(null), [time, setTime] = useState(0), [rangeStart, setRangeStart] = useState<number>(), [error, setError] = useState(""), [speed, setSpeed] = useState(1);
    const changeSpeed = (n: number) => { setSpeed(n); if (safe?.mode === "embed")
        send("speed", n);
    else if (video.current)
        video.current.playbackRate = n; };
    const safe = safePlayback(playback);
    const send = (action: "listen" | "play" | "pause" | "seek" | "speed", value?: number) => { if (action === "play")
        paused.current = false; if (action === "pause")
        paused.current = true; if (safe?.mode === "embed")
        frame.current?.contentWindow?.postMessage(JSON.stringify(embedCommand(safe.url, action, value)), new URL(safe.url).origin); };
    useEffect(() => { if (safe?.mode !== "embed")
        return; const receive = (e: MessageEvent) => { if (e.source !== frame.current?.contentWindow || e.origin !== new URL(safe.url).origin)
        return; const t = embedTime(e.data); if (t !== undefined) {
        setTime(t);
        onTime?.(t);
    } }; window.addEventListener("message", receive); return () => window.removeEventListener("message", receive); }, [playback.url, onTime]);
    useEffect(() => { if (seek && safe?.mode === "embed")
        send("seek", seek.start); }, [seek, playback.url]);
    useEffect(() => { setError(""); setRangeStart(undefined); setTime(0); }, [playback.url]);
    useEffect(() => { const v = video.current; if (!v || !seek)
        return; const apply = () => { v.currentTime = seek.start; v.pause(); }; if (v.readyState > 0)
        apply();
    else
        v.addEventListener("loadedmetadata", apply, { once: true }); return () => v.removeEventListener("loadedmetadata", apply); }, [seek, playback.url]);
    useEffect(() => {
        const actions = [
            { id: "media.video.playPause", title: "Play or pause", keys: ["Space", "k"], run: () => { const v = video.current; if (v) {
                    if (v.paused)
                        void v.play().catch(e => setError(String(e)));
                    else
                        v.pause();
                }
                else
                    send(paused.current ? "play" : "pause"); } },
            { id: "media.video.annotate", title: "Annotate timestamp", keys: ["a"], enabled: () => !!onAnnotate, run: () => onAnnotate?.({ kind: "time", start: video.current?.currentTime ?? time }) },
            ...([ ["backward", "Seek back five seconds", "ArrowLeft"], ["forward", "Seek forward five seconds", "ArrowRight"], ["backwardTen", "Seek back ten seconds", "j"], ["forwardTen", "Seek forward ten seconds", "l"], ["start", "Go to beginning", "Home"], ["end", "Go to end", "End"] ] as const).map(([id, title, key]) => ({
                id: `media.video.${id}`, title, keys: [key], run: () => {
                    const v = video.current, next = videoKey(key, v?.currentTime ?? time, v?.duration ?? Infinity, v?.paused ?? paused.current);
                    if (next?.time !== undefined) { if (v) v.currentTime = next.time; else send("seek", next.time); }
                },
            })),
        ];
        const root = (video.current || frame.current)?.closest("section");
        if (root) return registerSurfaceCommands("media.video", root, actions.map(s => ({ ...s, category: "Media", keys: { mac: s.keys, windows: s.keys, linux: s.keys } })));
    }, [playback.url, onAnnotate, time]);
    if (!safe)
        return <p role="alert">This video address is not supported.</p>;
    return <section className="kx-media" aria-label="Video reader" tabIndex={0} onKeyDown={e => { if (safe.mode !== "embed" || e.target !== e.currentTarget)
        return; const next = videoKey(e.key, time, Infinity, paused.current); if (!next)
        return; e.preventDefault(); if (next.time !== undefined)
        send("seek", next.time); if (next.paused !== undefined)
        send(next.paused ? "pause" : "play"); }}>
  {safe.mode === "embed" ? <iframe ref={frame} src={safe.url + (safe.url.includes("youtube") ? "?enablejsapi=1" : "")} title={title} onLoad={() => { send("listen"); if (seek)
            send("seek", seek.start); }} sandbox="allow-scripts allow-same-origin allow-presentation" allow="fullscreen; encrypted-media; picture-in-picture" allowFullScreen referrerPolicy="strict-origin-when-cross-origin"/> : <video ref={video} src={safe.url} aria-label={title} controls preload="metadata" onError={() => setError("This video cannot be played here. Its codec may not be supported.")} onTimeUpdate={e => { setTime(e.currentTarget.currentTime); onTime?.(e.currentTarget.currentTime); }} onKeyDown={e => { if ((e.target as HTMLElement).tagName !== "VIDEO")
            return; const v = e.currentTarget; const next = videoKey(e.key, v.currentTime, v.duration, v.paused); if (!next)
            return; e.preventDefault(); if (next.time !== undefined)
            v.currentTime = next.time; if (next.paused === true)
            v.pause(); if (next.paused === false)
            void v.play().catch(e => setError(String(e))); }}/>}
  {/* One line at any pane width: the range and annotate buttons drop their labels, then they and
      the speed go into the More menu; play, pause and the time stay. */}
  <OverflowToolbar label="Video controls" className="kx-media-toolbar">
    {safe.mode === "embed" && <OverflowItem id="play" priority={0} label="Play"><button onClick={() => send("play")}>Play</button><button onClick={() => send("pause")}>Pause</button></OverflowItem>}
    <OverflowItem id="time" priority={0} label="Playback time"><output aria-label="Playback time">{formatTime(time)}</output></OverflowItem>
    <OverflowItem id="speed" priority={3} label="Speed" menu={SPEEDS.map(n => ({ id: `speed-${n}`, label: `${n}×`, checked: speed === n, onSelect: () => changeSpeed(n), section: "Speed" }))}>
      <label>Speed <select aria-label="Playback speed" value={speed} onChange={e => changeSpeed(Number(e.target.value))}>{SPEEDS.map(n => <option key={n} value={n}>{n}×</option>)}</select></label>
    </OverflowItem>
    {onAnnotate && <OverflowItem id="annotate" priority={1} collapse="icon" label="Annotate timestamp" icon={<Icon name="comment" size={13} />}>
      <button title="Annotate timestamp" onClick={() => onAnnotate({ kind: "time", start: time })}><Icon name="comment" size={13} /><span data-ovf-label>Annotate timestamp</span></button>
    </OverflowItem>}
    {onAnnotate && <OverflowItem id="range" priority={2} collapse="icon" label={rangeStart === undefined ? "Start range" : `End range from ${formatTime(rangeStart)}`} icon={<Icon name="clock" size={13} />}>
      <button aria-pressed={rangeStart !== undefined} title={rangeStart === undefined ? "Start range" : "End range"} onClick={() => { if (rangeStart === undefined)
        setRangeStart(time);
    else {
        onAnnotate({ kind: "time", start: Math.min(rangeStart, time), end: Math.max(rangeStart, time) });
        setRangeStart(undefined);
    } }}><Icon name="clock" size={13} /><span data-ovf-label>{rangeStart === undefined ? "Start range" : `End range from ${formatTime(rangeStart)}`}</span></button>
    </OverflowItem>}
  </OverflowToolbar>{error && <p role="alert">{error}</p>}
 </section>;
}
