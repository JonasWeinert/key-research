// Insert › Icons (`icons`, also `insert.icon` run without a name): DeckCraft's icon library
// (`insert.icons`) by category, filtered as you type; Insert puts the chosen icon on the slide
// (`insert.icon {name}`).
import { useEffect, useMemo, useState } from "react";
import { query } from "@key/office-kit/dialogs/engine";
import { ListBox, Select, TextInput } from "@key/office-kit/dialogs/fields";
import { Row, Sheet } from "@key/office-kit/dialogs/Sheet";
import type { DialogComponent } from "@key/office-kit/state/editor";
import { registerDialog } from "../../state/controller";
import { errorOf } from "./common";

export interface IconEntry {
  name: string;
  label: string;
  category: string;
}

/** `insert.icons`'s answer, nameless entries dropped. */
export function iconsOf(v: unknown): IconEntry[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((x) => (x && typeof x === "object" ? (x as Record<string, unknown>) : {}))
    .map((x) => ({ name: String(x.name ?? ""), label: String(x.label ?? x.name ?? ""), category: String(x.category ?? "") }))
    .filter((x) => x.name);
}

/** The icons in `category` ("" = all) whose label, name or category has `filter`. */
export function filterIcons(list: IconEntry[], category: string, filter: string): IconEntry[] {
  const f = filter.trim().toLowerCase();
  return list.filter((i) => (!category || i.category === category) && (!f || `${i.label} ${i.name} ${i.category}`.toLowerCase().includes(f)));
}

const IconsDialog: DialogComponent = ({ editor, close }) => {
  const [list, setList] = useState<IconEntry[] | null>(null);
  const [category, setCategory] = useState("");
  const [filter, setFilter] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => void query(editor, "insert.icons", {}).then((v) => setList(iconsOf(v)), (e: unknown) => (setList([]), setError(errorOf(e)))), [editor]);
  const categories = useMemo(() => [...new Set((list ?? []).map((i) => i.category).filter(Boolean))], [list]);
  const shown = filterIcons(list ?? [], category, filter);
  const insert = async (name: string) => {
    await editor.run("insert.icon", { name });
    close();
  };
  return (
    <Sheet title="Insert Icons" width={440} close={close} name="icons" okLabel="Insert" okDisabled={!picked} error={error} onOk={() => (picked ? insert(picked) : undefined)}>
      <Row label="Category">
        <Select value={category} options={[{ value: "", label: "All" }, ...categories.map((c) => ({ value: c, label: c }))]} onChange={setCategory} label="Category" />
      </Row>
      <Row label="Search">
        <TextInput value={filter} onChange={setFilter} placeholder="Search icons" label="Search icons" />
      </Row>
      <ListBox
        label="Icons"
        items={shown.map((i) => ({ value: i.name, label: i.label, detail: category ? undefined : i.category }))}
        value={picked}
        onChange={setPicked}
        onActivate={(name) => void insert(name).catch((e: unknown) => setError(errorOf(e)))}
        height={240}
        empty={list ? "No icons match." : "Loading icons…"}
      />
    </Sheet>
  );
};

registerDialog("icons", IconsDialog);
