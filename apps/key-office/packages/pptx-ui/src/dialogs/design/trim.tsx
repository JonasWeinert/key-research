// Playback › Trim Media (`trim`, `ui.dialog {name: "trim"}`): the selected clip's start and end times and its
// fades, from `media.info`, saved with `media.options {trimStart, trimEnd, fadeIn, fadeOut}` (egui
// `dlg_trim`; PowerPoint shows the end as a time, the engine keeps what's cut off the end).
import { useState } from "react";
import { NumberInput } from "@key/office-kit/dialogs/fields";
import { Field, Grid, Note, Section, Sheet } from "@key/office-kit/dialogs/Sheet";
import { num, obj, query, str, useLoad } from "@key/office-kit/dialogs/engine";
import type { DialogComponent } from "@key/office-kit/state/editor";
import { registerDialog } from "../../state/controller";
import { seedOf, selectedShapes } from "./common";
import { clock, msToSeconds, secondsToMs, trimParams } from "./util";

const TrimDialog: DialogComponent = ({ editor, props, close }) => {
  const seed = seedOf(props);
  const id = num(seed.id) ?? selectedShapes(editor)[0] ?? null;
  const loaded = useLoad(async () => {
    const v = obj(await query(editor, "media.info", id === null ? {} : { id }));
    const o = obj(v.options);
    const duration = num(v.durationMs) ?? num(obj(v.probe).durationMs) ?? 0;
    const trimEnd = num(o.trimEnd) ?? 0;
    return {
      id: num(v.id), name: str(v.name), duration,
      start: num(o.trimStart) ?? 0, end: duration > 0 ? Math.max(0, duration - trimEnd) : 0, fadeIn: num(o.fadeIn) ?? 0, fadeOut: num(o.fadeOut) ?? 0,
    };
  }, [id]);
  const m = loaded.data;
  const [edit, setEdit] = useState<{ start: number; end: number; fadeIn: number; fadeOut: number } | null>(null);
  const t = edit ?? m;
  const set = (p: Partial<{ start: number; end: number; fadeIn: number; fadeOut: number }>) => t && setEdit({ start: t.start, end: t.end, fadeIn: t.fadeIn, fadeOut: t.fadeOut, ...p });
  const dur = m?.duration ?? 0;
  const maxS = dur > 0 ? msToSeconds(dur) : 86400;
  return (
    <Sheet
      title="Trim Media"
      subtitle={m?.name || undefined}
      width={420}
      okDisabled={!t}
      onOk={async () => {
        if (t && m && edit) await editor.run("media.options", { ...trimParams(dur, t.start, t.end, t.fadeIn, t.fadeOut), ...(m.id !== null ? { ids: [m.id] } : {}) });
        close();
      }}
      close={close}
      error={loaded.error}
      name="trim"
    >
      {t && (
        <>
          {dur > 0 && (
            <div className="kpx-dd-trim" aria-hidden="true">
              <span className="kpx-dd-trim-kept" style={{ left: `${(t.start / dur) * 100}%`, right: `${100 - (t.end / dur) * 100}%` }} />
            </div>
          )}
          <Section>
            <Grid cols={2}>
              <Field label="Start time (s)">
                <NumberInput value={msToSeconds(t.start)} min={0} max={maxS} step={0.1} decimals={3} label="Start time" onChange={(v) => v !== null && set({ start: secondsToMs(v), end: Math.max(t.end, secondsToMs(v)) })} />
              </Field>
              <Field label="End time (s)">
                <NumberInput value={msToSeconds(t.end)} min={0} max={maxS} step={0.1} decimals={3} label="End time" disabled={dur <= 0} onChange={(v) => v !== null && set({ end: secondsToMs(v), start: Math.min(t.start, secondsToMs(v)) })} />
              </Field>
              <Field label="Fade in (s)">
                <NumberInput value={msToSeconds(t.fadeIn)} min={0} max={maxS} step={0.25} decimals={2} label="Fade in" onChange={(v) => v !== null && set({ fadeIn: secondsToMs(v) })} />
              </Field>
              <Field label="Fade out (s)">
                <NumberInput value={msToSeconds(t.fadeOut)} min={0} max={maxS} step={0.25} decimals={2} label="Fade out" onChange={(v) => v !== null && set({ fadeOut: secondsToMs(v) })} />
              </Field>
            </Grid>
          </Section>
          <Note>{dur > 0 ? `Duration ${clock(dur)} · plays ${clock(Math.max(0, t.end - t.start))}` : "The clip's length isn't known, so only its start can be trimmed."}</Note>
        </>
      )}
    </Sheet>
  );
};

registerDialog("trim", TrimDialog);
