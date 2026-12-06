// Templates and Add-ins, and the Organizer (egui dialogs_templates.rs).
import { useState } from "react";
import type { DialogComponent, EditorController } from "../../../state/editor";
import { arr, bool, Btn, Check, dialog, engine, errorText, ListBox, obj, Row, Section, Sheet, str, TextField, useAsync } from "../kit";
import { InlineIcon as Icon } from "@key/office-kit/icons";

const TEMPLATE_FILTERS = [{ name: "Word templates", extensions: ["dotx", "dotm", "docx", "docm"] }];

async function pickTemplate(editor: EditorController): Promise<string | null> {
  return (await editor.host.files?.open({ filters: TEMPLATE_FILTERS })) ?? null;
}

const Templates: DialogComponent = ({ editor, close }) => {
  const info = useAsync(async () => obj(await engine(editor, "tools.templates", {})), []);
  if (info.loading) return <Sheet title="Templates and Add-ins" onCancel={close}><div className="kdxb-loading">Loading…</div></Sheet>;
  const was = { path: str(info.data?.template), link: bool(info.data?.linkStyles) };
  return <TemplatesForm editor={editor} close={close} was={was} />;
};

function TemplatesForm({ editor, close, was }: { editor: EditorController; close: () => void; was: { path: string; link: boolean } }) {
  const [path, setPath] = useState(was.path);
  const [link, setLink] = useState(was.link);
  const [error, setError] = useState<string | null>(null);
  const commands = (): [string, unknown][] => {
    const p = path.trim();
    if (!p) {
      if (was.path.trim()) return [["tools.detachTemplate", {}]];
      if (link !== was.link) return [["tools.linkStyles", { value: link }]];
      return [];
    }
    if (p !== was.path || link !== was.link || link) return [["tools.attachTemplate", { path: p, linkStyles: link, update: link }]];
    return [];
  };
  const accept = async () => {
    try {
      for (const [id, params] of commands()) await engine(editor, id, params);
      close();
    } catch (e) {
      setError(errorText(e));
    }
  };
  return (
    <Sheet
      title="Templates and Add-ins"
      size="md"
      onCancel={close}
      onAccept={accept}
      error={error}
      start={<Btn onClick={() => editor.openDialog("organizer", { file: path.trim() })}>Organizer…</Btn>}
    >
      <Section title="Document template">
        <Row>
          <TextField value={path} onChange={setPath} placeholder="No template attached" />
          <Btn
            size="small"
            disabled={!editor.host.files}
            title={editor.host.files ? undefined : "Pick a template on the desktop app"}
            onClick={async () => {
              const p = await pickTemplate(editor);
              if (p) setPath(p);
            }}
          >
            Attach…
          </Btn>
        </Row>
        <Row>
          <Check checked={link} onChange={setLink} label="Automatically update document styles" />
        </Row>
      </Section>
    </Sheet>
  );
}

const glyph = (ty: string) => (ty === "character" ? "a" : ty === "table" ? "#" : ty === "numbering" ? "1." : "¶");
const basename = (p: string) => p.split(/[\\/]/).pop() || "—";

const Organizer: DialogComponent = ({ editor, props, close }) => {
  const [file, setFile] = useState<string>(str(props?.file));
  const [left, setLeft] = useState<string | null>(null);
  const [right, setRight] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [rename, setRename] = useState<string | null>(null);
  const data = useAsync(async () => {
    const v = obj(await engine(editor, "styles.organizer", {}));
    // Without a file, start on the attached template (as Word does).
    let f = file;
    if (!f) f = str(obj(await engine(editor, "tools.templates", {})).template);
    let other: { name: string; type: string }[] = [];
    let err: string | null = null;
    if (f) {
      try {
        const o = obj(await engine(editor, "styles.organizer", { path: f }));
        other = arr(obj(o.file).styles).map((x) => ({ name: str(obj(x).name), type: str(obj(x).type) }));
      } catch (e) {
        err = errorText(e);
      }
    }
    if (f !== file) setFile(f);
    if (err) setMessage(err);
    return { mine: arr(v.document).map((x) => ({ id: str(obj(x).id), name: str(obj(x).name), type: str(obj(x).type), builtIn: bool(obj(x).builtIn, true) })), other };
  }, [file]);
  const mine = data.data?.mine ?? [];
  const other = data.data?.other ?? [];
  const leftStyle = mine.find((s) => s.id === left);
  const act = async (id: string, params: unknown) => {
    try {
      setMessage(null);
      await engine(editor, id, params);
      data.reload();
    } catch (e) {
      setMessage(errorText(e));
    }
  };
  return (
    <Sheet title="Organizer" size="xl" onCancel={close} cancelLabel="Close" error={message}>
      <div className="kdxb-split" style={{ gridTemplateColumns: "minmax(0,1fr) auto minmax(0,1fr)", alignItems: "start" }}>
        <Section title="In this document">
          <ListBox items={mine.map((s) => ({ key: s.id, label: s.name, detail: glyph(s.type) }))} value={left} onChange={setLeft} height={280} label="Document" />
        </Section>
        <div className="kdxb-stack" style={{ marginTop: 40 }}>
          <Btn disabled={!right} onClick={() => act("styles.copyFrom", { path: file, styles: [right] })}><Icon name="chevronLeft" size={10} /> Copy</Btn>
          <Btn disabled={!leftStyle || leftStyle.builtIn} onClick={() => (act("styles.delete", { style: left }), setLeft(null))}>Delete</Btn>
          <Btn disabled={!leftStyle || leftStyle.builtIn} onClick={() => setRename(leftStyle?.name ?? "")}>Rename…</Btn>
        </div>
        <Section title={`In ${basename(file)}`}>
          <ListBox items={other.map((s) => ({ key: s.name, label: s.name, detail: glyph(s.type) }))} value={right} onChange={setRight} height={280} label="Template" empty={file ? "No styles" : "Choose a template or document"} />
        </Section>
      </div>
      <Section>
        <Row label="Styles available in">
          <TextField value={file} onChange={() => {}} readOnly placeholder="No file" />
          <Btn
            size="small"
            disabled={!editor.host.files}
            onClick={async () => {
              const p = await pickTemplate(editor);
              if (p) (setRight(null), setFile(p));
            }}
          >
            Open File…
          </Btn>
        </Row>
        {rename != null && leftStyle && (
          <Row label="New name">
            <TextField value={rename} onChange={setRename} data-enter autoFocus onKeyDown={(e) => e.key === "Enter" && rename.trim() && (act("styles.rename", { style: left, name: rename.trim() }), setRename(null))} />
            <Btn size="small" disabled={!rename.trim()} onClick={() => (act("styles.rename", { style: left, name: rename.trim() }), setRename(null))}>Rename</Btn>
            <Btn size="small" onClick={() => setRename(null)}>Cancel</Btn>
          </Row>
        )}
      </Section>
    </Sheet>
  );
};

dialog("templates", Templates, { "tools.templates": () => true });
dialog("organizer", Organizer, { "styles.organizer": (p) => p == null || (p as Record<string, unknown>).path == null });
