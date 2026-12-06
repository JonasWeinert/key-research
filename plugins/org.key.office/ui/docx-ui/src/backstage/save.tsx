// File › Save As and Export (egui backstage/pages.rs, print_page.rs export_formats), and the
// Save / Don't Save / Cancel prompt.
import { useState } from "react";
import type { EditorController } from "../state/editor";
import { useEditorState } from "../state/editor";
import { Btn, Check, engine, errorText, Sheet, useAsync } from "../dialogs/b/kit";
import { addRecent, ErrorLine, EXPORT_FORMATS, EXPORT_WORD_2003, exportExt, exportName, fileInfo, fileName, folderOf, Icon, Page, saveAs, saveDocument, SAVE_TYPES, stemOf, useAction } from "./shared";

export type SaveChoice = "saved" | "discarded" | "cancelled";

/** Save / Don't Save / Cancel before the document goes away. */
export function SaveChangesPrompt({ editor, onDone, action = "closing" }: { editor: EditorController; onDone: (choice: SaveChoice) => void; action?: string }) {
  const title = useEditorState((s) => s.title);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    try {
      setError(null);
      if (await saveDocument(editor)) onDone("saved");
    } catch (e) {
      setError(errorText(e));
    }
  };
  return (
    <Sheet
      title={`Save changes to “${title}”?`}
      subtitle={`Your changes will be lost if you don't save them before ${action}.`}
      size="sm"
      center
      onCancel={() => onDone("cancelled")}
      onAccept={save}
      acceptLabel="Save"
      start={<Btn onClick={() => onDone("discarded")}>Don't Save</Btn>}
      error={error}
    >
      <span />
    </Sheet>
  );
}

function ActionCard({ icon, title, detail, onClick, disabled }: { icon: Parameters<typeof Icon>[0]["name"]; title: string; detail?: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" className="kbs-action" onClick={onClick} disabled={disabled}>
      <span><Icon name={icon} size={18} /></span>
      <span>
        <strong>{title}</strong>
        {detail && <small>{detail}</small>}
      </span>
    </button>
  );
}

export function SaveAsPage({ editor, leave }: { editor: EditorController; leave: () => void }) {
  const info = useAsync(() => fileInfo(editor), []);
  const templates = useAsync(() => engine<{ dir: string | null }>(editor, "file.listTemplates", {}), []);
  const { busy, error, act } = useAction();
  const title = useEditorState((s) => s.title);
  const path = info.data?.path;
  const asTemplate = async () => {
    const files = editor.host.files;
    if (!files) throw new Error("Saving needs Key's file dialogs.");
    const dir = templates.data?.dir;
    const name = `${stemOf(title)}.dotx`;
    const chosen = await files.save({ defaultPath: dir ? `${dir}/${name}` : name, filters: [{ name: "Word Template", extensions: ["dotx", "dotm"] }] });
    if (!chosen) return;
    const r = await engine<{ path: string }>(editor, "file.saveTemplate", { path: chosen });
    editor.host.notify?.(`Saved the template ${fileName(r?.path ?? chosen)}. It shows up in File › New under Personal.`, "info");
  };
  return (
    <Page title="Save As">
      <p className="kbs-lede">{path ? <>Saved in <span className="kbs-path">{folderOf(path)}</span></> : "This document hasn't been saved yet."}</p>
      <ErrorLine error={error} />
      <div className="kbs-actions">
        {SAVE_TYPES.map(([label, ext], i) => (
          <ActionCard
            key={ext}
            icon={i === 0 ? "folder" : "doc"}
            title={i === 0 ? "Browse…" : label.replace(/ \(\*\.\w+\)$/, "")}
            detail={i === 0 ? "Choose a folder and a name (Word Document)" : `.${ext}`}
            disabled={!!busy}
            onClick={() => void act(ext, async () => (await saveAs(editor, ext)) && leave())}
          />
        ))}
        <ActionCard
          icon="templates"
          title="Save as Word Template…"
          detail="In your templates folder: File › New lists it under Personal"
          disabled={!!busy}
          onClick={() => void act("template", asTemplate)}
        />
      </div>
    </Page>
  );
}

export function ExportPage({ editor }: { editor: EditorController }) {
  const title = useEditorState((s) => s.title);
  const markup = useEditorState((s) => s.commands["file.printMarkup"]?.checked ?? false);
  const { busy, error, act } = useAction();
  const run = (format: string) =>
    act(format, async () => {
      const files = editor.host.files;
      if (!files) throw new Error("Exporting needs Key's file dialogs.");
      const ext = exportExt(format);
      const label = EXPORT_FORMATS.find((f) => f.format === format)?.label ?? ext.toUpperCase();
      let path = await files.save({ defaultPath: exportName(stemOf(title), format), filters: [{ name: label, extensions: [ext] }] });
      if (!path) return;
      if (format === "pdf") await engine(editor, "file.exportPdf", { path });
      else if (format === "png") {
        const page = (editor.state.selection.caret?.page ?? 0) + 1;
        await engine(editor, "file.exportPng", { path, page });
      } else if (format === "xml" || format === EXPORT_WORD_2003) {
        path = exportName(path, "xml");
        await engine(editor, "file.saveAs", { path, format: format === "xml" ? "flatopc" : EXPORT_WORD_2003 });
      } else {
        await engine(editor, "file.saveAs", { path });
        if (["docx", "odt", "ott", "fodt", "rtf"].includes(format)) addRecent(path);
      }
      editor.host.notify?.(`Exported ${fileName(path)}`, "info");
    });
  return (
    <Page title="Export">
      <p className="kbs-lede">Save a copy in another format. Printing goes through a PDF you can print from any viewer.</p>
      <ErrorLine error={error} />
      <div style={{ margin: "0 0 16px" }}>
        <Check
          checked={!!markup}
          onChange={(value) => void engine(editor, "file.printMarkup", { value })}
          label="Include markup (comments beside each page and tracked changes)"
        />
      </div>
      <div className="kbs-actions">
        {EXPORT_FORMATS.map((f) => (
          <ActionCard key={f.format} icon={f.format === "pdf" ? "export" : "doc"} title={f.label} detail={f.detail} disabled={!!busy} onClick={() => void run(f.format)} />
        ))}
      </div>
    </Page>
  );
}
