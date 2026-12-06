// Slide Show › Custom Slide Show › Custom Shows… (`customShow`, also `show.customShow {}`): the
// deck's custom shows, and Define Custom Show (a name and the slides in show order) for New, Edit
// and Copy; each change runs `show.customShow {name, slides}` or `{name, delete: true}`.
import { useState } from "react";
import { ListBox, TextInput } from "@key/office-kit/dialogs/fields";
import { Button, Columns, Note, Row, Section, Sheet } from "@key/office-kit/dialogs/Sheet";
import { useLoad } from "@key/office-kit/dialogs/engine";
import type { DialogComponent, EditorController } from "@key/office-kit/state/editor";
import { registerDialog, type PptxController } from "../../state/controller";
import { errorOf } from "./common";
import { customShows, forgetShow, noteShow, type CustomShow } from "./shows";
import { move, nextShowName } from "./util";
import { InlineIcon as Icon } from "@key/office-kit/icons";

function slideTitles(editor: EditorController): string[] {
  const slides = (editor as PptxController).deck?.deckSlides ?? [];
  if (slides.length) return slides.map((s, i) => `${i + 1}. ${s.title?.trim() || "Slide " + (i + 1)}`);
  return editor.state.pages.map((_, i) => `${i + 1}. Slide ${i + 1}`);
}

/** Define Custom Show: the deck's slides on the left, the show's on the right. */
function Define({ editor, show, names, done }: { editor: EditorController; show: CustomShow; names: string[]; done: (saved: CustomShow | null) => void }) {
  const titles = slideTitles(editor);
  const [name, setName] = useState(show.name);
  const [slides, setSlides] = useState<number[]>(show.slides ?? []);
  const [left, setLeft] = useState<number | null>(titles.length ? 0 : null);
  const [right, setRight] = useState<number | null>(null);
  const clash = name.trim() !== show.name && names.includes(name.trim());
  return (
    <Sheet
      title="Define Custom Show"
      width={620}
      okDisabled={!name.trim() || !slides.length || clash}
      onOk={async () => {
        const n = name.trim();
        if (show.name && n !== show.name) await editor.run("show.customShow", { name: show.name, delete: true }).then(() => forgetShow(editor, show.name));
        await editor.run("show.customShow", { name: n, slides });
        noteShow(editor, n, slides);
        done({ name: n, slides });
      }}
      close={() => done(null)}
      error={clash ? "A custom show with this name already exists." : null}
      name="defineCustomShow"
    >
      <Section>
        <Row label="Slide show name">
          <TextInput value={name} onChange={setName} label="Slide show name" />
        </Row>
      </Section>
      <Columns template="minmax(0, 1fr) auto minmax(0, 1fr)">
        <Section title="Slides in presentation">
          <ListBox<number> items={titles.map((t, i) => ({ value: i, label: t }))} value={left} onChange={setLeft} onActivate={(i) => setSlides([...slides, i])} height={220} label="Slides in presentation" />
        </Section>
        <div className="kpx-dd-transfer">
          <Button disabled={left === null} onClick={() => left !== null && (setSlides([...slides, left]), setRight(slides.length))}>Add <Icon name="chevronRight" size={10} /></Button>
          <Button disabled={right === null} onClick={() => right !== null && (setSlides(slides.filter((_, i) => i !== right)), setRight(slides.length > 1 ? Math.min(right, slides.length - 2) : null))}><Icon name="chevronLeft" size={10} /> Remove</Button>
        </div>
        <Section title="Slides in custom show">
          <ListBox<number> items={slides.map((s, i) => ({ value: i, label: titles[s] ?? `${s + 1}.` }))} value={right} onChange={setRight} height={220} label="Slides in custom show" empty="Add slides from the left." />
          <div className="kpx-dd-buttons">
            <Button disabled={right === null || right === 0} onClick={() => right !== null && (setSlides(move(slides, right, -1)), setRight(right - 1))}>Move Up</Button>
            <Button disabled={right === null || right >= slides.length - 1} onClick={() => right !== null && (setSlides(move(slides, right, 1)), setRight(right + 1))}>Move Down</Button>
          </div>
        </Section>
      </Columns>
    </Sheet>
  );
}

const CustomShowsDialog: DialogComponent = ({ editor, close }) => {
  const loaded = useLoad(() => customShows(editor), []);
  const [shows, setShows] = useState<CustomShow[] | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [defining, setDefining] = useState<CustomShow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const list = shows ?? loaded.data?.shows ?? [];
  const names = list.map((s) => s.name);
  const current = list.find((s) => s.name === sel) ?? null;
  const replace = (next: CustomShow[]) => setShows(next.sort((a, b) => a.name.localeCompare(b.name)));

  if (defining)
    return (
      <Define
        editor={editor}
        show={defining}
        names={names}
        done={(saved) => {
          if (saved) {
            replace([...list.filter((s) => s.name !== saved.name && s.name !== defining.name), saved]);
            setSel(saved.name);
          }
          setDefining(null);
        }}
      />
    );

  return (
    <Sheet title="Custom Shows" width={440} onOk={close} okLabel="Close" noCancel close={close} error={error ?? loaded.error} name="customShow">
      <Columns template="minmax(0, 1fr) auto">
        <Section title="Custom shows">
          <ListBox<string>
            items={list.map((s) => ({ value: s.name, label: s.name, detail: s.slides ? `${s.slides.length} slide${s.slides.length === 1 ? "" : "s"}` : undefined }))}
            value={sel}
            onChange={setSel}
            onActivate={(n) => setDefining(list.find((s) => s.name === n) ?? null)}
            height={200}
            label="Custom shows"
            empty="No custom shows yet."
          />
        </Section>
        <div className="kpx-dd-transfer" data-top>
          <Button onClick={() => setDefining({ name: nextShowName(names), slides: [] })}>New…</Button>
          <Button disabled={!current} onClick={() => current && setDefining(current)}>Edit…</Button>
          <Button
            disabled={!current}
            onClick={() => {
              if (!current) return;
              setError(null);
              editor.run("show.customShow", { name: current.name, delete: true }).then(
                () => {
                  forgetShow(editor, current.name);
                  replace(list.filter((s) => s.name !== current.name));
                  setSel(null);
                },
                (e) => setError(errorOf(e)),
              );
            }}
          >
            Remove
          </Button>
          <Button disabled={!current?.slides} onClick={() => current?.slides && setDefining({ name: "", slides: current.slides })}>Copy</Button>
        </div>
      </Columns>
      {loaded.data && !loaded.data.complete && <Note>Custom shows made before this window opened may not be listed.</Note>}
    </Sheet>
  );
};

registerDialog("customShow", CustomShowsDialog);
