// Define New Bullet (Home › Paragraph › Bullets › Define New Bullet…), from egui's dialogs_bullet.rs:
// the bullet character (Symbol…), its font, size, bold, italic and colour (Font…), its alignment and
// a preview. Opens on the caret's bullet when it is a one-character bullet; OK runs one
// `para.defineBullet`, which gives the selected paragraphs a list of their own.
import { useEffect, useState } from "react";
import { registerDialog, type DialogComponent, type EditorController } from "../../state/editor";
import { Button, GreyText, Preview, Radios, Section, Sheet, Note, normalizeHex, openChild, query, type ChildProps } from "../shared";
import type { LevelJson } from "./list-util";

export interface BulletForm {
  ch: string;
  /** The bullet's own font; "" = the text's. */
  font: string;
  /** Points; null = the text's size. */
  size: number | null;
  bold: boolean;
  italic: boolean;
  /** "#RRGGBB", "auto", or "" (automatic). */
  color: string;
  align: "left" | "center" | "right";
}

export const plainBullet = (ch = "•"): BulletForm => ({ ch, font: "", size: null, bold: false, italic: false, color: "", align: "left" });

/** DefineBulletForm::params. */
export function bulletParams(f: BulletForm): Record<string, unknown> {
  const v: Record<string, unknown> = { char: f.ch, font: f.font, align: f.align, bold: f.bold, italic: f.italic };
  if (f.size !== null) v.size = f.size;
  const hex = normalizeHex(f.color);
  v.color = hex ? hex.slice(1) : "auto";
  return v;
}

const chars = (s: string) => [...s].length;

/** The caret's bullet when it is a bullet of one character (egui's DefineBulletForm::new). */
async function readBullet(editor: EditorController): Promise<BulletForm> {
  const list = editor.state.format.list;
  if (!list) return plainBullet();
  try {
    const got = (await query(editor, "list.get")) as { levels?: LevelJson[] };
    const l = got.levels?.[Math.min(8, Math.max(0, list.level))];
    if (!l || l.format !== "bullet" || chars(l.text ?? "") !== 1) return plainBullet();
    const align = l.align === "center" || l.align === "right" ? l.align : "left";
    // `list.get` reports no bullet size: the size box opens empty (the text's size).
    return { ch: l.text!, font: l.font ?? "", size: null, bold: !!l.bold, italic: !!l.italic, color: l.color ? normalizeHex(l.color) ?? "" : "", align };
  } catch {
    return plainBullet();
  }
}

/** The bullet's size in the preview: its points between 4 and 20 (11 for the text's). */
const previewPt = (size: number | null) => Math.min(20, Math.max(4, size !== null && size >= 1 && size <= 1638 ? size : 11));

function BulletPreview({ form }: { form: BulletForm }) {
  const pt = previewPt(form.size);
  const color = normalizeHex(form.color) ?? undefined;
  const rows = Array.from({ length: 7 }, (_, i) => i);
  return (
    <Preview height={130} center={false} label="Preview">
      <div className="kdx-bullet-preview">
        {rows.map((i) =>
          i >= 2 && i < 5 ? (
            <div key={i} className="kdx-bullet-row">
              <span className="kdx-bullet-mark" data-align={form.align}>
                <span style={{ fontFamily: form.font ? `"${form.font}"` : undefined, fontSize: `${pt * 1.15}px`, fontWeight: form.bold ? 700 : 400, fontStyle: form.italic ? "italic" : "normal", color }}>{form.ch}</span>
              </span>
              <span className="kdx-bullet-text" />
            </div>
          ) : (
            <div key={i} className="kdx-bullet-row">
              <GreyText lines={1} />
            </div>
          ),
        )}
      </div>
    </Preview>
  );
}

function describe(f: BulletForm): string {
  const parts = [f.font || "Text font", f.size !== null ? `${f.size} pt` : "text size"];
  if (f.bold) parts.push("Bold");
  if (f.italic) parts.push("Italic");
  if (normalizeHex(f.color)) parts.push(normalizeHex(f.color)!);
  return parts.join(", ");
}

const DefineBullet: DialogComponent = ({ editor, props, close }) => {
  const onResult = props?.onResult as ChildProps<BulletForm>["onResult"];
  const [form, setForm] = useState<BulletForm | null>(null);
  useEffect(() => {
    let live = true;
    void readBullet(editor).then((f) => live && setForm(f));
    return () => {
      live = false;
    };
  }, [editor]);
  const f = form ?? plainBullet();
  const set = (patch: Partial<BulletForm>) => setForm({ ...f, ...patch });
  const valid = chars(f.ch) === 1 && (f.size === null || (f.size >= 1 && f.size <= 1638));

  const pickSymbol = async () => {
    const pick = await openChild<{ char: string; font: string }>(editor, "symbol", { char: f.ch || "•", font: f.font, modal: true });
    if (pick) setForm((now) => ({ ...(now ?? f), ch: pick.char, font: pick.font ? pick.font : (now ?? f).font }));
  };
  const pickFont = async () => {
    const got = await openChild<{ font?: string; size: number | null; bold: boolean; italic: boolean; color: string }>(editor, "font", {
      forBullet: true,
      initial: { font: f.font, size: f.size, bold: f.bold, italic: f.italic, color: f.color },
    });
    if (got)
      setForm((now) => ({
        ...(now ?? f),
        font: got.font !== undefined ? got.font : (now ?? f).font,
        size: got.size,
        bold: got.bold,
        italic: got.italic,
        color: got.color,
      }));
  };

  const ok = async () => {
    if (onResult) return onResult(f);
    await editor.run("para.defineBullet", bulletParams(f));
    close();
  };

  return (
    <Sheet title="Define New Bullet" width={440} onOk={ok} okDisabled={!form || !valid} close={close} name="defineBullet">
      <Section title="Bullet character">
        <div className="kdx-row">
          <span className="kdx-bullet-current" aria-label="Bullet character" style={{ fontFamily: f.font ? `"${f.font}"` : undefined }}>
            {f.ch}
          </span>
          <div className="kdx-row-control">
            <Button onClick={() => void pickSymbol()}>Symbol…</Button>
            <Button onClick={() => void pickFont()}>Font…</Button>
          </div>
        </div>
        <div className="kdx-row">
          <span className="kdx-muted">{describe(f)}</span>
        </div>
      </Section>
      <Section title="Alignment">
        <div className="kdx-pad">
          <Radios<BulletForm["align"]>
            row
            value={f.align}
            options={[
              ["left", "Left"],
              ["center", "Center"],
              ["right", "Right"],
            ]}
            onChange={(align) => set({ align })}
          />
        </div>
      </Section>
      <Section title="Preview" plain>
        <BulletPreview form={f} />
      </Section>
      {chars(f.ch) !== 1 && <Note tone="error">Choose one character for the bullet.</Note>}
    </Sheet>
  );
};

registerDialog("defineBullet", DefineBullet);
