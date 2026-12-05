export interface Playback {
    mode: "video" | "embed";
    url: string;
}
/** Defense at the iframe boundary: Rust supplies these exact canonical player URLs. */
export function safePlayback(value: unknown): Playback | undefined {
    if (!value || typeof value !== "object")
        return;
    const { mode, url } = value as Record<string, unknown>;
    if (typeof url !== "string")
        return;
    if (mode === "embed" && (/^https:\/\/www\.youtube-nocookie\.com\/embed\/[A-Za-z0-9_-]{11}$/.test(url) || /^https:\/\/player\.vimeo\.com\/video\/\d{1,15}$/.test(url)))
        return { mode, url };
    if (mode === "video") {
        try {
            const u = new URL(url);
            if ((u.protocol === "https:" || u.protocol === "http:" || u.protocol === "key-media:") && !u.username && !u.password)
                return { mode, url };
        }
        catch { }
    }
}
export function videoKey(key: string, time: number, duration: number, paused: boolean) {
    if (key === " " || key === "k")
        return { paused: !paused };
    if (key === "ArrowLeft" || key === "j")
        return { time: Math.max(0, time - (key === "j" ? 10 : 5)) };
    if (key === "ArrowRight" || key === "l")
        return { time: Math.min(Number.isFinite(duration) ? duration : Infinity, time + (key === "l" ? 10 : 5)) };
    if (key === "Home")
        return { time: 0 };
    if (key === "End" && Number.isFinite(duration))
        return { time: duration };
}
export function formatTime(time: number) { if (!Number.isFinite(time) || time < 0)
    return "0:00"; return `${Math.floor(time / 60)}:${String(Math.floor(time % 60)).padStart(2, "0")}`; }
export function embedCommand(url: string, action: "listen" | "play" | "pause" | "seek" | "speed", value?: number) {
    const youtube = new URL(url).hostname === "www.youtube-nocookie.com";
    if (action === "listen")
        return youtube ? { event: "listening", id: "key-media" } : { method: "addEventListener", value: "timeupdate" };
    if (youtube)
        return { event: "command", func: { play: "playVideo", pause: "pauseVideo", seek: "seekTo", speed: "setPlaybackRate" }[action], args: value === undefined ? [] : action === "seek" ? [value, true] : [value] };
    return { method: { play: "play", pause: "pause", seek: "setCurrentTime", speed: "setPlaybackRate" }[action], ...(value === undefined ? {} : { value }) };
}
export function embedTime(raw: unknown): number | undefined {
    try {
        const data = typeof raw === "string" ? JSON.parse(raw) : raw;
        const time = data?.event === "infoDelivery" ? data.info?.currentTime : data?.event === "timeupdate" ? data.data?.seconds : undefined;
        return typeof time === "number" && Number.isFinite(time) && time >= 0 ? time : undefined;
    }
    catch {
        return;
    }
}
/** The length an embedded player reports with its time (YouTube's infoDelivery, Vimeo's timeupdate). */
export function embedDuration(raw: unknown): number | undefined {
    try {
        const data = typeof raw === "string" ? JSON.parse(raw) : raw;
        const d = data?.event === "infoDelivery" ? data.info?.duration : data?.event === "timeupdate" ? data.data?.duration : undefined;
        return typeof d === "number" && Number.isFinite(d) && d > 0 ? d : undefined;
    }
    catch {
        return;
    }
}
/** "0:04" for a moment, "0:04–0:08" for a stretch. */
export function rangeLabel(start: number, end?: number) {
    return end === undefined || end - start < 0.5 ? formatTime(start) : `${formatTime(start)}–${formatTime(end)}`;
}
