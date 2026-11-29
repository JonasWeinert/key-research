// Playback › Media Options: how the selected video or audio plays in the slide show (Start,
// Volume, Play Across Slides, Loop until Stopped, Rewind after Playing, Hide During Show, Play
// Full Screen), from `media.info`'s options; OK sends `media.options` with what changed.
import { useEffect, useState } from "react";
import { Check, Select } from "@key/office-kit/dialogs/fields";
import { Row, Section, Sheet } from "@key/office-kit/dialogs/Sheet";
import { ask } from "@key/office-kit/ribbon/util";
import type { DialogComponent } from "@key/office-kit/state/editor";
import { registerDialog } from "../../state/controller";
import { changedOnly, mediaOptionsSeed, obj, type MediaOptions } from "./params";

export const VOLUMES: [number, string][] = [[0, "Mute"], [0.25, "Low"], [0.5, "Medium"], [1, "High"]];
/** The volume choice nearest a level. */
export const nearestVolume = (v: number) => VOLUMES.reduce((a, b) => (Math.abs(b[0] - v) < Math.abs(a[0] - v) ? b : a))[0];

const MediaOptionsDialog: DialogComponent = ({ editor, close }) => {
  const [seed, setSeed] = useState<MediaOptions | null>(null);
  const [now, setNow] = useState<MediaOptions>(mediaOptionsSeed(null));
  const [video, setVideo] = useState(true);
  useEffect(() => {
    let live = true;
    ask<unknown>(editor, "media.info", {}, null).then((info) => {
      if (!live || !info) return;
      const s = mediaOptionsSeed(info);
      s.volume = nearestVolume(s.volume);
      setSeed(s);
      setNow(s);
      setVideo(obj(info).video !== false);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const set = (p: Partial<MediaOptions>) => setNow((n) => ({ ...n, ...p }));
  return (
    <Sheet
      title="Media Options"
      width={400}
      close={close}
      name="mediaOptions"
      onOk={async () => {
        const params = changedOnly(seed, now);
        if (params) await editor.run("media.options", params);
        close();
      }}
    >
      <Section>
        <Row label="Start">
          <Select value={now.autoplay ? "auto" : "click"} options={[{ value: "click", label: "When Clicked On" }, { value: "auto", label: "Automatically" }]} onChange={(v) => set({ autoplay: v === "auto" })} label="Start" />
        </Row>
        <Row label="Volume">
          <Select value={nearestVolume(now.volume)} options={VOLUMES.map(([value, label]) => ({ value, label }))} onChange={(volume) => set({ volume })} label="Volume" />
        </Row>
      </Section>
      <Section>
        <Check checked={now.acrossSlides} onChange={(acrossSlides) => set({ acrossSlides })} label="Play Across Slides" />
        <Check checked={now.loop} onChange={(loop) => set({ loop })} label="Loop until Stopped" />
        <Check checked={now.rewind} onChange={(rewind) => set({ rewind })} label="Rewind after Playing" />
        <Check checked={now.hide} onChange={(hide) => set({ hide })} label="Hide While Not Playing" />
        {video && <Check checked={now.fullScreen} onChange={(fullScreen) => set({ fullScreen })} label="Play Full Screen" />}
      </Section>
    </Sheet>
  );
};

registerDialog("mediaOptions", MediaOptionsDialog);
