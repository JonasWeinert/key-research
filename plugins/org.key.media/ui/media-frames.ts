// Frames of a video for the filmstrip, the hover preview and clip thumbnails: a hidden, muted
// copy of the video seeks to each asked time in turn and draws it. Frames are cached by half
// second; a hover preview replaces any preview still waiting, so scrubbing never queues up.
const W = 320, H = 180, CACHE = 240;

type Job = { t: number; done: (frame: HTMLCanvasElement) => void };

export function paintFrame(canvas: HTMLCanvasElement, frame: CanvasImageSource) {
    const ctx = canvas.getContext?.("2d");
    if (!ctx)
        return;
    try {
        ctx.drawImage(frame, 0, 0, canvas.width, canvas.height);
    }
    catch { }
}

export class FrameGrabber {
    private video: HTMLVideoElement;
    private queue: Job[] = [];
    private peekJob?: Job;
    private busy = false;
    private failed = false;
    private disposed = false;
    private cache = new Map<number, HTMLCanvasElement>();
    constructor(src: string) {
        this.video = document.createElement("video");
        this.video.muted = true;
        this.video.preload = "auto";
        this.video.addEventListener("error", () => { this.failed = true; this.queue = []; this.peekJob = undefined; });
        this.video.src = src;
    }
    /** Draws the frame at `t` into `canvas` once it is ready. */
    draw(t: number, canvas: HTMLCanvasElement) {
        const key = Math.max(0, Math.round(t * 2) / 2), hit = this.cache.get(key);
        if (hit)
            return paintFrame(canvas, hit);
        this.queue.push({ t: key, done: f => paintFrame(canvas, f) });
        void this.pump();
    }
    /** The hover preview: the nearest frame at once, the exact one when it is ready. */
    peek(t: number, canvas: HTMLCanvasElement) {
        const key = Math.max(0, Math.round(t * 2) / 2);
        const near = this.nearest(key);
        if (near)
            paintFrame(canvas, near);
        if (this.cache.has(key))
            return;
        this.peekJob = { t: key, done: f => paintFrame(canvas, f) };
        void this.pump();
    }
    private nearest(t: number) {
        let best: HTMLCanvasElement | undefined, gap = Infinity;
        for (const [k, c] of this.cache)
            if (Math.abs(k - t) < gap) {
                gap = Math.abs(k - t);
                best = c;
            }
        return best;
    }
    private ready() {
        if (this.video.readyState >= 2)
            return Promise.resolve(true);
        return new Promise<boolean>(r => {
            const t = setTimeout(() => r(false), 8000);
            this.video.addEventListener("loadeddata", () => { clearTimeout(t); r(true); }, { once: true });
        });
    }
    private async pump() {
        if (this.busy || this.failed || this.disposed)
            return;
        const job = this.peekJob ?? this.queue.shift();
        if (!job)
            return;
        if (job === this.peekJob)
            this.peekJob = undefined;
        const hit = this.cache.get(job.t);
        if (hit) {
            job.done(hit);
            return void this.pump();
        }
        this.busy = true;
        try {
            if (!(await this.ready()))
                return void (this.failed = true);
            const v = this.video, d = Number.isFinite(v.duration) ? v.duration : job.t + 1;
            await new Promise<void>(r => {
                const t = setTimeout(r, 4000);
                v.addEventListener("seeked", () => { clearTimeout(t); r(); }, { once: true });
                v.currentTime = Math.min(job.t + 0.05, Math.max(0, d - 0.05));
            });
            if (this.disposed)
                return;
            const frame = document.createElement("canvas");
            frame.width = W;
            frame.height = H;
            paintFrame(frame, v);
            this.cache.set(job.t, frame);
            if (this.cache.size > CACHE)
                this.cache.delete(this.cache.keys().next().value!);
            job.done(frame);
            for (const other of this.queue.filter(j => j.t === job.t))
                other.done(frame);
            this.queue = this.queue.filter(j => j.t !== job.t);
        }
        finally {
            this.busy = false;
        }
        void this.pump();
    }
    dispose() {
        this.disposed = true;
        this.queue = [];
        this.peekJob = undefined;
        this.video.removeAttribute("src");
        try {
            this.video.load();
        }
        catch { }
    }
}
