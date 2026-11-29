// Slide Show › Set Up Slide Show (`setupShow`, also `show.setup {}`): the show type, its options,
// which slides (all, a range or a custom show) and how slides advance (egui `dlg_setup_show`).
import { useState } from "react";
import { Check, NumberInput, Radios, Select } from "@key/office-kit/dialogs/fields";
import { Columns, Section, Sheet } from "@key/office-kit/dialogs/Sheet";
import { query, useLoad } from "@key/office-kit/dialogs/engine";
import type { DialogComponent } from "@key/office-kit/state/editor";
import { registerDialog, type PptxController } from "../../state/controller";
import { customShows } from "./shows";
import { readShowSetup, showSetupParams, type ShowSetup } from "./util";

const SetupShowDialog: DialogComponent = ({ editor, close }) => {
  const count = Math.max(1, (editor as PptxController).deck?.deckSlides.length || editor.state.pages.length);
  const loaded = useLoad(async () => {
    const [setup, shows] = await Promise.all([query(editor, "show.setup", {}), customShows(editor)]);
    return { setup: readShowSetup(setup, count), shows: shows.shows.map((s) => s.name) };
  }, []);
  const [edit, setEdit] = useState<ShowSetup | null>(null);
  const s = edit ?? loaded.data?.setup;
  const set = (p: Partial<ShowSetup>) => s && setEdit({ ...s, ...p });
  const shows = loaded.data?.shows ?? [];
  return (
    <Sheet
      title="Set Up Show"
      width={600}
      okDisabled={!s}
      onOk={async () => {
        if (s && edit) await editor.run("show.setup", showSetupParams(s, count));
        close();
      }}
      close={close}
      error={loaded.error}
      name="setupShow"
    >
      {s && (
        <Columns template="1fr 1fr">
          <div>
            <Section title="Show type">
              <Radios<string>
                value={s.type}
                options={[["speaker", "Presented by a speaker (full screen)"], ["browsed", "Browsed by an individual (window)"], ["kiosk", "Browsed at a kiosk (full screen)"]]}
                onChange={(v) => set({ type: v, ...(v === "kiosk" ? { loop: true } : {}) })}
              />
            </Section>
            <Section title="Show options">
              <Check checked={s.type === "kiosk" ? true : s.loop} disabled={s.type === "kiosk"} label="Loop continuously until 'Esc'" onChange={(v) => set({ loop: v })} />
              <Check checked={s.noNarration} label="Show without narration" onChange={(v) => set({ noNarration: v })} />
              <Check checked={s.noAnimation} label="Show without animation" onChange={(v) => set({ noAnimation: v })} />
              <Check checked={s.showMediaControls} label="Show media controls" onChange={(v) => set({ showMediaControls: v })} />
            </Section>
          </div>
          <div>
            <Section title="Show slides">
              <Radios<string>
                value={s.slides}
                options={[["all", "All"], ["range", "From"], ...(shows.length ? ([["custom", "Custom show"]] as [string, string][]) : [])]}
                onChange={(v) => set({ slides: v as ShowSetup["slides"], ...(v === "custom" && !s.custom ? { custom: shows[0] } : {}) })}
              />
              <div className="kpx-dd-range" data-disabled={s.slides !== "range" || undefined}>
                <NumberInput value={s.from} min={1} max={count} decimals={0} width={72} label="From" disabled={s.slides !== "range"} onChange={(v) => v !== null && set({ from: v, to: Math.max(v, s.to) })} />
                <span>to</span>
                <NumberInput value={s.to} min={1} max={count} decimals={0} width={72} label="To" disabled={s.slides !== "range"} onChange={(v) => v !== null && set({ to: v, from: Math.min(v, s.from) })} />
              </div>
              {shows.length > 0 && (
                <Select<string> value={s.custom || null} options={shows} disabled={s.slides !== "custom"} label="Custom show" onChange={(v) => set({ custom: v })} />
              )}
            </Section>
            <Section title="Advance slides">
              <Radios<string> value={s.useTimings ? "timings" : "manual"} options={[["manual", "Manually"], ["timings", "Using timings, if present"]]} onChange={(v) => set({ useTimings: v === "timings" })} />
            </Section>
          </div>
        </Columns>
      )}
    </Sheet>
  );
};

registerDialog("setupShow", SetupShowDialog);
