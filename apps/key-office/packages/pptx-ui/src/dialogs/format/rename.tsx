// The rename prompts: Rename Section (Home › Slides › Section, the rail's and sorter's section
// menus), Rename Shape (the Selection pane) and Rename Layout (Slide Master › Edit Master). Each
// starts from the current name (egui's `dlg_rename_section`).
import { useMemo, useState } from "react";
import { TextInput } from "@key/office-kit/dialogs/fields";
import { Sheet } from "@key/office-kit/dialogs/Sheet";
import type { DialogComponent, EditorController } from "@key/office-kit/state/editor";
import { registerDialog } from "../../state/controller";
import { deckOf, selectedShape, targetIds } from "./common";
import { num, seedOf, str, type P } from "./params";

interface Target {
  title: string;
  label: string;
  name: string;
  command: string;
  params: (name: string) => P;
  missing?: string;
}

/** What a rename acts on, from its request or the current section, shape or layout. */
export function renameTarget(kind: "section" | "shape" | "layout", editor: EditorController, seed: P): Target {
  if (kind === "section") {
    const d = deckOf(editor).deck;
    const index = num(seed.index) ?? d.slides[d.current]?.section ?? (d.sections.length ? 0 : undefined);
    return {
      title: "Rename Section",
      label: "Section name",
      name: str(seed.name) ?? (index !== undefined ? (d.sections[index]?.name ?? "") : ""),
      command: "section.rename",
      params: (name) => ({ index, name }),
      missing: index === undefined ? "This presentation has no sections. Add one with Home › Section › Add Section." : undefined,
    };
  }
  if (kind === "shape") {
    const id = num(seed.id) ?? targetIds(editor)[0];
    const shape = selectedShape(editor);
    return {
      title: "Rename Shape",
      label: "Name",
      name: str(seed.name) ?? (shape && shape.id === id ? shape.name : ""),
      command: "shape.rename",
      params: (name) => ({ id, name }),
      missing: id === undefined ? "Select a shape first." : undefined,
    };
  }
  const view = editor.state.view as { current?: number; surfaces?: { kind: string; name?: string | null; master: number; layout?: number | null }[] };
  const surface = view.surfaces?.[view.current ?? -1];
  return {
    title: "Rename Layout",
    label: "Layout name",
    name: str(seed.name) ?? surface?.name ?? "",
    command: "master.renameLayout",
    params: (name) => {
      const p: P = { name };
      if (seed.master !== undefined) p.master = seed.master;
      if (seed.layout !== undefined) p.layout = seed.layout;
      return p;
    },
    missing: surface && surface.kind !== "layout" && surface.kind !== "master" ? "Open View › Slide Master and choose a layout first." : undefined,
  };
}

const rename = (kind: "section" | "shape" | "layout"): DialogComponent =>
  function RenameDialog({ editor, props, close }) {
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const target = useMemo(() => renameTarget(kind, editor, seedOf(props)), [editor, props]);
    const [name, setName] = useState(target.name);
    return (
      <Sheet
        title={target.title}
        width={380}
        presentation="dialog"
        close={close}
        name={`rename-${kind}`}
        okLabel="Rename"
        okDisabled={!!target.missing || !name.trim() || name.trim() === target.name}
        onOk={async () => {
          await editor.run(target.command, target.params(name.trim()));
          close();
        }}
        error={target.missing}
      >
        <label className="kdx-field">
          <span>{target.label}</span>
          <TextInput value={name} onChange={setName} autoFocus label={target.label} />
        </label>
      </Sheet>
    );
  };

registerDialog("renameSection", rename("section"));
registerDialog("renameShape", rename("shape"));
registerDialog("renameLayout", rename("layout"));
