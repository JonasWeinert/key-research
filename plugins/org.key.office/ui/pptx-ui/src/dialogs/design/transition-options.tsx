// Transitions › Effect Options… (`transitionOptions`, also `transition.options` without an option):
// the selected slides' transition, its effect option (the kind's own, from `transition.list`), its
// duration and sound, and how the slide advances; Apply to All copies it to every slide.
import { useState } from "react";
import { Check, NumberInput, Select } from "@key/office-kit/dialogs/fields";
import { Button, Field, Grid, Section, Sheet } from "@key/office-kit/dialogs/Sheet";
import { query, runSteps, useLoad } from "@key/office-kit/dialogs/engine";
import type { DialogComponent } from "@key/office-kit/state/editor";
import { registerDialog } from "../../state/controller";
import { readTransition, SOUNDS, transitionEditOf, transitionList, transitionOptionLabel, transitionSteps, type TransitionEdit } from "./util";

const TransitionOptionsDialog: DialogComponent = ({ editor, close }) => {
  const loaded = useLoad(async () => {
    const [list, slide] = await Promise.all([query(editor, "transition.list"), query(editor, "slide.inspect", {})]);
    const t = readTransition(slide);
    return { list: transitionList(list), start: transitionEditOf(t), hasSound: t.sound != null };
  }, []);
  const [edit, setEdit] = useState<TransitionEdit | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = loaded.data?.start;
  const s = edit ?? start;
  const list = loaded.data?.list ?? [];
  const info = s ? list.find((t) => t.id === s.kind) : undefined;
  const set = (p: Partial<TransitionEdit>) => s && setEdit({ ...s, ...p });
  const none = !s || s.kind === "none";

  const apply = async (all: boolean) => {
    if (!s || !start) return close();
    setBusy(true);
    setError(null);
    try {
      const steps = transitionSteps(start, s, all);
      if (steps.length) await runSteps(editor, steps);
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const categories = [...new Set(list.map((t) => t.category))];
  return (
    <Sheet
      title="Transition Effect Options"
      width={480}
      onOk={() => apply(false)}
      okDisabled={!s || busy}
      footerStart={<Button disabled={!s || busy} onClick={() => void apply(true)}>Apply to All</Button>}
      close={close}
      error={error ?? loaded.error}
      name="transitionOptions"
    >
      {s && (
        <>
          <Section title="Transition">
            <Grid cols={2}>
              <Field label="Effect">
                <Select<string>
                  value={s.kind}
                  label="Effect"
                  options={[{ value: "none", label: "None" }, ...categories.flatMap((c) => list.filter((t) => t.category === c && t.id !== "none").map((t) => ({ value: t.id, label: `${t.label}` })))]}
                  onChange={(kind) => {
                    const t = list.find((x) => x.id === kind);
                    set({ kind, option: t?.options[0] ?? "", duration: t ? t.duration / 1000 : s.duration });
                  }}
                />
              </Field>
              <Field label="Effect options" disabled={!info?.options.length}>
                <Select<string>
                  value={info?.options.length ? (info.options.includes(s.option) ? s.option : info.options[0]) : null}
                  label="Effect options"
                  disabled={!info?.options.length}
                  options={(info?.options ?? []).map((o) => ({ value: o, label: transitionOptionLabel(s.kind, o) }))}
                  onChange={(option) => set({ option })}
                />
              </Field>
              <Field label="Duration (s)" disabled={none}>
                <NumberInput value={s.duration} min={0} max={59} step={0.25} decimals={2} label="Duration" disabled={none} onChange={(v) => v !== null && set({ duration: v })} />
              </Field>
              <Field label="Sound">
                <Select<string>
                  value={s.sound}
                  label="Sound"
                  options={[
                    ...(loaded.data?.hasSound ? [{ value: "keep", label: "(Current sound)" }] : []),
                    { value: "none", label: "[No Sound]" },
                    { value: "stop", label: "[Stop Previous Sound]" },
                    ...SOUNDS.map(([value, label]) => ({ value, label })),
                  ]}
                  onChange={(sound) => set({ sound })}
                />
              </Field>
            </Grid>
            <Check checked={s.soundLoop} disabled={s.sound === "none" || s.sound === "stop"} label="Loop until next sound" onChange={(v) => set({ soundLoop: v })} />
          </Section>
          <Section title="Advance slide">
            <Check checked={s.onClick} label="On mouse click" onChange={(v) => set({ onClick: v })} />
            <div className="kpx-dd-range">
              <Check checked={s.after !== null} label="After" onChange={(v) => set({ after: v ? (s.after ?? 0) : null })} />
              <NumberInput value={s.after} min={0} max={3599} step={1} decimals={2} width={84} suffix="s" label="Advance after" disabled={s.after === null} onChange={(v) => set({ after: v })} />
            </div>
          </Section>
        </>
      )}
    </Sheet>
  );
};

registerDialog("transitionOptions", TransitionOptionsDialog);
