// Insert › Links › Zoom (`zoomInsert`, also `insert.zoom {}`): a Summary, Section or Slide Zoom,
// the slides or sections it shows picked from their pictures, and whether it returns to the zoom
// slide (`insert.zoom {kind, slides | sections, returnToZoom}`).
import { useState } from "react";
import { Check } from "@key/office-kit/dialogs/fields";
import { Note, Section, Sheet } from "@key/office-kit/dialogs/Sheet";
import { useSyncExternalStore } from "react";
import type { DialogComponent } from "@key/office-kit/state/editor";
import { registerDialog, type PptxController } from "../../state/controller";
import { SlideThumb } from "../../rail/thumbs";
import { seedOf } from "./common";
import { zoomParams } from "./util";

type Kind = "summary" | "section" | "slide";
const KINDS: { id: Kind; label: string; tip: string }[] = [
  { id: "summary", label: "Summary Zoom", tip: "Choose the slides that start each part of your presentation." },
  { id: "section", label: "Section Zoom", tip: "Choose the sections to show." },
  { id: "slide", label: "Slide Zoom", tip: "Choose the slides to show." },
];

const ZoomInsertDialog: DialogComponent = ({ editor, props, close }) => {
  const d = editor as PptxController;
  const deck = useSyncExternalStore(d.subscribeDeck, () => d.deck);
  const seed = seedOf(props);
  const given = typeof seed.kind === "string" && KINDS.some((k) => k.id === seed.kind) ? (seed.kind as Kind) : "slide";
  const [kind, setKind] = useState<Kind>(given);
  const [picked, setPicked] = useState<number[]>([]);
  const [back, setBack] = useState<boolean | null>(null);
  const slides = deck.deckSlides.length ? deck.deckSlides : deck.slides;
  const sections = deck.sections;
  const returnToZoom = back ?? kind !== "slide";
  const toggle = (i: number) => setPicked(picked.includes(i) ? picked.filter((x) => x !== i) : [...picked, i]);
  const tabs = sections.length ? KINDS : KINDS.filter((k) => k.id !== "section");
  return (
    <Sheet
      title="Insert Zoom"
      subtitle={KINDS.find((k) => k.id === kind)?.tip}
      width={640}
      tabs={tabs.map((k) => ({ id: k.id, label: k.label }))}
      tab={kind}
      onTab={(t) => (setKind(t as Kind), setPicked([]))}
      okLabel="Insert"
      okDisabled={!picked.length && !(kind === "summary" && sections.length > 0)}
      onOk={async () => {
        await editor.run("insert.zoom", zoomParams(kind, picked, returnToZoom));
        close();
      }}
      close={close}
      name="zoomInsert"
    >
      {kind === "section" ? (
        <Section title="Sections">
          <div className="kpx-dd-zoom-grid">
            {sections.map((s, i) => (
              <button key={i} type="button" className="kpx-dd-zoom-tile" aria-pressed={picked.includes(i)} disabled={!s.count} onClick={() => toggle(i)}>
                <span className="kpx-dd-zoom-pic">{s.count > 0 && <SlideThumb editor={d} slide={slides[s.start]} index={s.start} />}</span>
                <span className="kpx-dd-zoom-label">{s.name || `Section ${i + 1}`}</span>
              </button>
            ))}
          </div>
        </Section>
      ) : (
        <Section title="Slides">
          <div className="kpx-dd-zoom-grid">
            {slides.map((s, i) => (
              <button key={s.id >= 0 ? s.id : i} type="button" className="kpx-dd-zoom-tile" aria-pressed={picked.includes(i)} onClick={() => toggle(i)}>
                <span className="kpx-dd-zoom-pic">
                  <SlideThumb editor={d} slide={s} index={i} />
                </span>
                <span className="kpx-dd-zoom-label">{`${i + 1}. ${s.title?.trim() || "Slide"}`}</span>
              </button>
            ))}
          </div>
        </Section>
      )}
      <Section>
        <Check checked={returnToZoom} onChange={setBack} label="Return to zoom" hint="After the zoomed-in part plays, the show comes back to the zoom slide." />
        {kind === "summary" && <Note>A Summary slide with these zooms is added before the first one. With none picked, each section's first slide is used.</Note>}
      </Section>
    </Sheet>
  );
};

registerDialog("zoomInsert", ZoomInsertDialog);
