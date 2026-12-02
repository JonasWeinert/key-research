// Insert › Photo Album (`photoAlbum`, the engine's request from `insert.photoAlbum` without
// pictures, or `insert.photoAlbumEdit` seeded with the album): pictures and text boxes in order,
// each picture turned and corrected, the layout, frame, captions, black and white and theme;
// Create (`insert.photoAlbum`) or Update (`insert.photoAlbumEdit`) (egui `photo_album_dialog`).
import { useState } from "react";
import { Check, ListBox, Select, TextInput } from "@key/office-kit/dialogs/fields";
import { Button, Columns, Field, Grid, Note, Section, Sheet } from "@key/office-kit/dialogs/Sheet";
import { arr, bool, obj, query, str, useLoad } from "@key/office-kit/dialogs/engine";
import type { DialogComponent } from "@key/office-kit/state/editor";
import { registerDialog } from "../../state/controller";
import { errorOf, pickFiles, seedOf } from "./common";
import { albumItems, albumLabel, albumParams, isPicture, MAX_ALBUM, move, nudge, rotate, type AlbumItem } from "./util";

const PICTURES = { name: "Pictures", extensions: ["png", "jpg", "jpeg", "gif", "bmp", "tif", "tiff", "webp"] };
const LAYOUTS: [string, string][] = [["fit", "Fit to slide"], ["1", "1 picture"], ["2", "2 pictures"], ["4", "4 pictures"], ["1title", "1 picture with title"], ["2title", "2 pictures with title"], ["4title", "4 pictures with title"]];
const FRAMES: [string, string][] = [["none", "None"], ["rect", "Rectangle"], ["rounded", "Rounded Rectangle"], ["simple", "Simple Frame, White"]];

function Preview({ item }: { item: AlbumItem | undefined }) {
  if (!item) return <div className="kpx-dd-album-preview" data-empty>No picture selected</div>;
  if (!isPicture(item)) return <div className="kpx-dd-album-preview" data-text>{item.text || "Text Box"}</div>;
  if (!item.data) return <div className="kpx-dd-album-preview" data-empty>{albumLabel(item)}</div>;
  const filter = `brightness(${1 + (item.brightness ?? 0)}) contrast(${1 + (item.contrast ?? 0)})`;
  return (
    <div className="kpx-dd-album-preview">
      <img src={`data:image/*;base64,${item.data}`} alt="" style={{ transform: `rotate(${item.rot ?? 0}deg)`, filter }} />
    </div>
  );
}

const PhotoAlbumDialog: DialogComponent = ({ editor, props, close }) => {
  const seed = seedOf(props);
  const editing = Array.isArray(seed.items) || Array.isArray(seed.pictures);
  const themes = useLoad(async () => {
    const [t, inspect] = await Promise.all([query(editor, "design.themes"), query(editor, "document.inspect").catch(() => ({}))]);
    return { names: arr(obj(t).themes).map((x) => str(obj(x).name)).filter(Boolean), current: str(obj(inspect).theme) };
  }, []);
  const [items, setItems] = useState<AlbumItem[]>(() => albumItems(seed.items ?? seed.pictures));
  const [sel, setSel] = useState<number | null>(items.length ? 0 : null);
  const [boxText, setBoxText] = useState("Text Box");
  const [layout, setLayout] = useState(str(seed.layout) || "1");
  const [frame, setFrame] = useState(str(seed.frame) || "rect");
  const [captions, setCaptions] = useState(bool(seed.captions));
  const [grayscale, setGrayscale] = useState(bool(seed.grayscale));
  const [theme, setTheme] = useState<string | null>(str(seed.theme) || null);
  const [error, setError] = useState<string | null>(null);
  const themeWas = str(seed.theme) || themes.data?.current || "";
  const shownTheme = theme ?? themeWas;
  const current = sel === null ? undefined : items[sel];
  const full = items.length >= MAX_ALBUM;

  const add = (more: AlbumItem[]) => {
    if (!more.length) return;
    const room = Math.max(0, MAX_ALBUM - items.length);
    if (more.length > room) setError(`A photo album holds at most ${MAX_ALBUM} pictures or text boxes.`);
    const next = [...items, ...more.slice(0, room)];
    setItems(next);
    setSel(next.length - 1);
  };
  const change = (f: (i: AlbumItem) => AlbumItem) => sel !== null && isPicture(items[sel]) && setItems(items.map((x, i) => (i === sel ? f(x) : x)));

  return (
    <Sheet
      title={editing ? "Edit Photo Album" : "Photo Album"}
      width={620}
      okLabel={editing ? "Update" : "Create"}
      okDisabled={!items.length}
      onOk={async () => {
        await editor.run(editing ? "insert.photoAlbumEdit" : "insert.photoAlbum", albumParams({ items, layout, frame, captions, grayscale, theme: shownTheme, themeWas, album: seed.album }));
        close();
      }}
      close={close}
      error={error}
      name="photoAlbum"
    >
      <Columns template="minmax(0, 1fr) 200px">
        <Section title="Pictures in album">
          <ListBox<number>
            items={items.map((it, i) => ({ value: i, label: `${i + 1}  ${albumLabel(it)}` }))}
            value={sel}
            onChange={setSel}
            height={190}
            label="Pictures in album"
            empty="Add pictures or text boxes."
          />
          <div className="kpx-dd-buttons">
            <Button
              disabled={full}
              onClick={() => {
                setError(null);
                pickFiles(editor, PICTURES, true).then((files) => add(files.map((f) => ({ ...f }))), (e) => setError(errorOf(e)));
              }}
            >
              Add Pictures…
            </Button>
            <Button disabled={full || !boxText.trim()} onClick={() => add([{ text: boxText.trim().slice(0, 400) }])}>New Text Box</Button>
            <Button disabled={sel === null || sel === 0} onClick={() => sel !== null && (setItems(move(items, sel, -1)), setSel(sel - 1))}>Move Up</Button>
            <Button disabled={sel === null || sel >= items.length - 1} onClick={() => sel !== null && (setItems(move(items, sel, 1)), setSel(sel + 1))}>Move Down</Button>
            <Button
              disabled={sel === null}
              onClick={() => {
                if (sel === null) return;
                const next = items.filter((_, i) => i !== sel);
                setItems(next);
                setSel(next.length ? Math.min(sel, next.length - 1) : null);
              }}
            >
              Remove
            </Button>
          </div>
          <Field label="Text for a new text box">
            <TextInput value={boxText} onChange={setBoxText} label="Text for a new text box" />
          </Field>
        </Section>
        <Section title="Preview">
          <Preview item={current} />
          <div className="kpx-dd-buttons" data-compact>
            <Button disabled={!isPicture(current)} onClick={() => change((i) => rotate(i, -90))}>Rotate Left</Button>
            <Button disabled={!isPicture(current)} onClick={() => change((i) => rotate(i, 90))}>Rotate Right</Button>
            <Button disabled={!isPicture(current)} onClick={() => change((i) => nudge(i, "contrast", 0.1))}>Contrast +</Button>
            <Button disabled={!isPicture(current)} onClick={() => change((i) => nudge(i, "contrast", -0.1))}>Contrast −</Button>
            <Button disabled={!isPicture(current)} onClick={() => change((i) => nudge(i, "brightness", 0.1))}>Brightness +</Button>
            <Button disabled={!isPicture(current)} onClick={() => change((i) => nudge(i, "brightness", -0.1))}>Brightness −</Button>
          </div>
          {isPicture(current) && <Note>{`Rotation ${current?.rot ?? 0}°, brightness ${(current?.brightness ?? 0).toFixed(1)}, contrast ${(current?.contrast ?? 0).toFixed(1)}`}</Note>}
        </Section>
      </Columns>
      <Section title="Picture options">
        <Check checked={captions} onChange={setCaptions} label="Captions below ALL pictures" disabled={layout === "fit"} />
        <Check checked={grayscale} onChange={setGrayscale} label="ALL pictures black and white" />
      </Section>
      <Section title="Album layout">
        <Grid cols={3}>
          <Field label="Picture layout">
            <Select<string> value={layout} options={LAYOUTS} onChange={setLayout} label="Picture layout" />
          </Field>
          <Field label="Frame shape">
            <Select<string> value={frame} options={FRAMES} onChange={setFrame} label="Frame shape" disabled={layout === "fit"} />
          </Field>
          <Field label="Theme">
            <Select<string> value={shownTheme || null} options={[...new Set([...(themes.data?.names ?? []), ...(shownTheme ? [shownTheme] : [])])]} onChange={setTheme} label="Theme" />
          </Field>
        </Grid>
      </Section>
    </Sheet>
  );
};

registerDialog("photoAlbum", PhotoAlbumDialog);
