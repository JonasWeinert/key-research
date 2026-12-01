import { expect, it } from "vitest";
import { safePlayback, videoKey, formatTime, embedCommand, embedTime } from "../ui/media-video";
it("restricts iframe targets and handles bounded keyboard seeking", () => {
    expect(safePlayback({ mode: "embed", url: "https://www.youtube-nocookie.com/embed/abcdefghijk" })).toBeDefined();
    for (const url of ["javascript:bad()", "https://www.youtube-nocookie.com.evil.org/embed/abcdefghijk", "https://player.vimeo.com/video/12?evil=1"])
        expect(safePlayback({ mode: "embed", url })).toBeUndefined();
    expect(safePlayback({ mode: "video", url: "key-media://workspace/source/id" })).toBeDefined();
    expect(videoKey("ArrowLeft", 2, 30, false)).toEqual({ time: 0 });
    expect(videoKey("l", 25, 30, false)).toEqual({ time: 30 });
    expect(videoKey(" ", 2, 30, false)).toEqual({ paused: true });
    expect(formatTime(125)).toBe("2:05");
});
it("uses provider commands and ignores malformed player times", () => { expect(embedCommand("https://www.youtube-nocookie.com/embed/abcdefghijk", "seek", 12)).toMatchObject({ func: "seekTo", args: [12, true] }); expect(embedCommand("https://player.vimeo.com/video/12", "speed", 1.5)).toEqual({ method: "setPlaybackRate", value: 1.5 }); expect(embedTime({ event: "infoDelivery", info: { currentTime: 12 } })).toBe(12); expect(embedTime("malformed")).toBeUndefined(); expect(embedTime({ event: "timeupdate", data: { seconds: -1 } })).toBeUndefined(); });
