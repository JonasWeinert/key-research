// Animations › Effect Options… (`animationOptions`, also `animation.options` and `animation.timing`
// without params): PowerPoint's effect dialog for the selected object's animation (or `index`, from
// the Animation Pane). Effect: the effect's own options (`animation.list`) and how text animates
// (`animation.options`); Timing: start, delay, duration, repeat, rewind and the trigger
// (`animation.timing`). Both run as one undo step.
import { useState } from "react";
import { Check, NumberInput, Radios, Select } from "@key/office-kit/dialogs/fields";
import { Field, Grid, Note, Section, Sheet } from "@key/office-kit/dialogs/Sheet";
import { arr, num, obj, query, runSteps, str, useLoad } from "@key/office-kit/dialogs/engine";
import type { DialogComponent } from "@key/office-kit/state/editor";
import { registerDialog } from "../../state/controller";
import { seedOf, selectedShapes } from "./common";
import { animationEditOf, animationInfo, animationList, animationOptionLabel, animationSteps, readAnimations, REPEATS, targetAnimation, type AnimationEdit } from "./util";

const TEXT_BUILDS: [string, string][] = [["asOne", "As One Object"], ["byParagraph", "By Paragraph"], ["byWord", "By Word"], ["byLetter", "By Letter"]];
const STARTS: [string, string][] = [["onClick", "On Click"], ["withPrevious", "With Previous"], ["afterPrevious", "After Previous"]];

const AnimationOptionsDialog: DialogComponent = ({ editor, props, close }) => {
  const seed = seedOf(props);
  const [tab, setTab] = useState(seed.tab === "timing" || seed.command === "animation.timing" ? "timing" : "effect");
  const loaded = useLoad(async () => {
    const [anims, list, slide] = await Promise.all([query(editor, "animation.get", {}), query(editor, "animation.list"), query(editor, "slide.inspect", {})]);
    const all = readAnimations(anims);
    const sel = selectedShapes(editor);
    const target = targetAnimation(all, sel, num(seed.index));
    const mine = target ? all.filter((a) => (num(seed.index) !== null ? a.index === target.index : sel.includes(a.shape))) : [];
    const shapes = arr(obj(slide).shapes).map(obj).map((s) => ({ id: num(s.id) ?? -1, name: str(s.name) || `Shape ${num(s.id)}` }));
    return { target, count: mine.length, info: target ? animationInfo(animationList(list), target.effect, target.class) : undefined, shapes };
  }, []);
  const target = loaded.data?.target ?? null;
  const [edit, setEdit] = useState<AnimationEdit | null>(null);
  const start = target ? animationEditOf(target) : null;
  const s = edit ?? start;
  const set = (p: Partial<AnimationEdit>) => s && setEdit({ ...s, ...p });
  const info = loaded.data?.info;
  const options = info?.options ?? [];
  const index = target && loaded.data && loaded.data.count <= 1 ? target.index : null;
  const shapes = (loaded.data?.shapes ?? []).filter((x) => x.id !== target?.shape);

  return (
    <Sheet
      title={info?.label ? `${info.label}` : "Effect Options"}
      subtitle={loaded.data && loaded.data.count > 1 ? `Changes apply to the ${loaded.data.count} animations of the selection.` : undefined}
      width={480}
      tabs={[{ id: "effect", label: "Effect" }, { id: "timing", label: "Timing" }]}
      tab={tab}
      onTab={setTab}
      okDisabled={!s}
      onOk={async () => {
        if (s && start) {
          const steps = animationSteps(start, s, index);
          if (steps.length) await runSteps(editor, steps);
        }
        close();
      }}
      close={close}
      error={loaded.error}
      name="animationOptions"
    >
      {loaded.data && !target && <Note>Select an animated object, or pick an animation in the Animation Pane.</Note>}
      {s && tab === "effect" && (
        <>
          <Section title="Settings">
            {options.length > 0 ? (
              <Field label="Direction">
                <Select<string> value={options.includes(s.option) ? s.option : null} options={options.map((o) => ({ value: o, label: animationOptionLabel(target!.effect, o) }))} label="Direction" onChange={(option) => set({ option })} />
              </Field>
            ) : (
              <Note>This effect has no options.</Note>
            )}
          </Section>
          <Section title="Enhancements">
            <Field label="Animate text">
              <Select<string> value={s.textBuild} options={TEXT_BUILDS} label="Animate text" onChange={(textBuild) => set({ textBuild })} />
            </Field>
          </Section>
        </>
      )}
      {s && tab === "timing" && (
        <>
          <Section>
            <Grid cols={2}>
              <Field label="Start">
                <Select<string> value={s.start} options={STARTS} label="Start" onChange={(v) => set({ start: v })} />
              </Field>
              <Field label="Delay (s)">
                <NumberInput value={s.delay} min={0} max={600} step={0.25} decimals={2} label="Delay" onChange={(v) => v !== null && set({ delay: v })} />
              </Field>
              <Field label="Duration (s)">
                <NumberInput value={s.duration} min={0.01} max={600} step={0.25} decimals={2} label="Duration" onChange={(v) => v !== null && set({ duration: v })} />
              </Field>
              <Field label="Repeat">
                <Select<number> value={REPEATS.some(([v]) => v === s.repeat) ? s.repeat : null} options={REPEATS} label="Repeat" onChange={(v) => set({ repeat: v })} />
              </Field>
            </Grid>
            <Check checked={s.rewind} label="Rewind when done playing" onChange={(v) => set({ rewind: v })} />
          </Section>
          <Section title="Triggers">
            <Radios<string>
              value={s.trigger === null ? "sequence" : "shape"}
              options={[["sequence", "Animate as part of click sequence"], ["shape", "Start effect on click of"]]}
              onChange={(v) => set({ trigger: v === "sequence" ? null : (s.trigger ?? shapes[0]?.id ?? null) })}
            />
            <div className="kpx-dd-indent">
              <Select<number>
                value={s.trigger}
                disabled={s.trigger === null || !shapes.length}
                options={shapes.map((x) => ({ value: x.id, label: x.name }))}
                label="Trigger shape"
                onChange={(v) => set({ trigger: v })}
              />
            </div>
          </Section>
        </>
      )}
    </Sheet>
  );
};

registerDialog("animationOptions", AnimationOptionsDialog);
