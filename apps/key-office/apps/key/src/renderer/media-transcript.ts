import type { Cue, TimeAnchor } from "./media-types";
export const TRANSCRIPT_PAGE = 100;
export function activeCue(cues: Cue[], time: number) {
    let lo = 0, hi = cues.length;
    while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (cues[mid].start <= time)
            lo = mid + 1;
        else
            hi = mid;
    }
    for (let i = lo - 1; i >= 0; i--)
        if (cues[i].end > time)
            return i;
    return -1;
}
export function cueRange(cues: Cue[], a: number, b: number): TimeAnchor | undefined {
    const from = Math.min(a, b), to = Math.max(a, b);
    if (!Number.isInteger(from) || from < 0 || to >= cues.length)
        return;
    return { kind: "time", start: cues[from].start, end: Math.max(...cues.slice(from, to + 1).map(c => c.end)) };
}
