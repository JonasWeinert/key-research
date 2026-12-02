// Home › New Slide › Reuse Slides… (`reuseSlides`, also `slide.reuse` without a file): choose a
// presentation, tick the slides to bring in (`slide.reuseList` lists them), keep their formatting
// or take this deck's theme, and insert them after the current slide (`slide.reuse`; egui
// `dlg_reuse_slides`).
import { useState } from "react";
import { Check } from "@key/office-kit/dialogs/fields";
import { Button, Note, Section, Sheet } from "@key/office-kit/dialogs/Sheet";
import { arr, bool, num, obj, query, str } from "@key/office-kit/dialogs/engine";
import type { DialogComponent } from "@key/office-kit/state/editor";
import { registerDialog } from "../../state/controller";
import { errorOf, pickFiles, seedOf, type Picked } from "./common";

const DECKS = { name: "Presentations", extensions: ["pptx", "pptm", "potx", "ppsx", "odp"] };

interface Listed {
  source: Picked;
  name: string;
  slides: { index: number; title: string; hidden: boolean }[];
}

/** `slide.reuse` for the slides ticked. */
export function reuseParams(source: Picked, picked: number[], keep: boolean): Record<string, unknown> {
  return { ...source, slides: [...picked].sort((a, b) => a - b), keepFormatting: keep };
}

const ReuseSlidesDialog: DialogComponent = ({ editor, props, close }) => {
  const seed = seedOf(props);
  const [listed, setListed] = useState<Listed | null>(null);
  const [off, setOff] = useState<Set<number>>(new Set());
  const [keep, setKeep] = useState(bool(seed.keepFormatting));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = async () => {
    setError(null);
    try {
      const [source] = await pickFiles(editor, DECKS);
      if (!source) return;
      setBusy(true);
      const v = obj(await query(editor, "slide.reuseList", source));
      const slides = arr(v.slides).map(obj).map((s) => ({ index: num(s.index) ?? 0, title: str(s.title), hidden: bool(s.hidden) }));
      setListed({ source, name: str(v.name) || source.name, slides });
      setOff(new Set());
    } catch (e) {
      setError(errorOf(e));
    } finally {
      setBusy(false);
    }
  };
  const picked = listed ? listed.slides.map((s) => s.index).filter((i) => !off.has(i)) : [];

  return (
    <Sheet
      title="Reuse Slides"
      width={480}
      okLabel={picked.length > 1 ? `Insert ${picked.length} Slides` : "Insert Slide"}
      okDisabled={!listed || !picked.length || busy}
      onOk={async () => {
        if (!listed) return;
        await editor.run("slide.reuse", reuseParams(listed.source, picked, keep));
        close();
      }}
      footerStart={<Button onClick={() => void open()} disabled={busy}>{listed ? "Choose Another…" : "Browse…"}</Button>}
      close={close}
      error={error}
      name="reuseSlides"
    >
      {!listed ? (
        <Section>
          <Note>Choose a presentation to insert its slides after the current slide.</Note>
          <Button variant="primary" onClick={() => void open()} disabled={busy}>
            Browse…
          </Button>
        </Section>
      ) : (
        <Section
          title={`Slides in ${listed.name}`}
          aside={
            <span className="kpx-dd-aside">
              <Button variant="ghost" onClick={() => setOff(new Set())}>Select All</Button>
              <Button variant="ghost" onClick={() => setOff(new Set(listed.slides.map((s) => s.index)))}>Select None</Button>
            </span>
          }
        >
          <div className="kpx-dd-checklist">
            {listed.slides.map((s) => (
              <Check
                key={s.index}
                checked={!off.has(s.index)}
                label={`${s.index + 1}  ${s.title.trim() || "(no title)"}`}
                hint={s.hidden ? "Hidden" : undefined}
                onChange={(on) => {
                  const next = new Set(off);
                  if (on) next.delete(s.index);
                  else next.add(s.index);
                  setOff(next);
                }}
              />
            ))}
            {!listed.slides.length && <Note>This presentation has no slides.</Note>}
          </div>
        </Section>
      )}
      <Section>
        <Check checked={keep} onChange={setKeep} label="Keep source formatting" />
      </Section>
    </Sheet>
  );
};

registerDialog("reuseSlides", ReuseSlidesDialog);
