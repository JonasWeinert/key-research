// "Get the missing fonts" (egui font_download.rs): the missing fonts their publishers give away,
// grouped by download page, how to add them, and "Don't show this again". Key only links to the
// page: it never downloads or bundles fonts. The list is `font.missing`'s.
import { useState } from "react";
import type { DialogComponent, EditorController } from "../../../state/editor";
import { arr, bool, Btn, Check, dialog, engine, errorText, obj, Section, Sheet, str, useAsync } from "../kit";

const LISTED = 12;
const PREF = "key-docx.fontDownloadNotice";
const SEEN = "key-docx.fontDownloadSeen";

interface Row {
  font: string;
  shownAs: string[];
  publisher: string;
  url: string;
  restricted: boolean;
}

async function rows(editor: EditorController): Promise<Row[]> {
  const v = obj(await engine(editor, "font.missing", {}));
  return arr(v.missing)
    .map(obj)
    .filter((f) => f.download && typeof f.download === "object")
    .map((f) => {
      const d = obj(f.download);
      return { font: str(f.font), shownAs: arr<string>(f.shownAs), publisher: str(d.publisher), url: str(d.url), restricted: bool(d.restricted) };
    })
    .slice(0, LISTED);
}

function groups(fonts: Row[]) {
  const out: { fonts: string[]; shownAs: string[]; publisher: string; url: string; restricted: boolean }[] = [];
  for (const f of fonts) {
    let g = out.find((x) => x.url === f.url && x.publisher === f.publisher && x.restricted === f.restricted);
    if (!g) out.push((g = { fonts: [], shownAs: [], publisher: f.publisher, url: f.url, restricted: f.restricted }));
    g.fonts.push(f.font);
    for (const s of f.shownAs) if (!g.shownAs.includes(s)) g.shownAs.push(s);
  }
  return out;
}

const read = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const write = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* preferences unavailable */
  }
};
/** Whether the box shows by itself (File › Options › General turns it back on). */
export const fontNoticeOn = () => read(PREF) !== "off";
export const setFontNotice = (on: boolean) => write(PREF, on ? "on" : "off");

/** Offer the downloads once per document opened from a file (DocxEditor calls this after opening). */
export async function offerFontDownloads(editor: EditorController, documentKey: string): Promise<void> {
  if (!fontNoticeOn()) return;
  const seen: string[] = JSON.parse(read(SEEN) ?? "[]");
  if (seen.includes(documentKey)) return;
  write(SEEN, JSON.stringify([...seen.slice(-255), documentKey]));
  if (editor.state.dialog) return;
  try {
    if ((await rows(editor)).length) editor.openDialog("fontDownload");
  } catch {
    /* no list: nothing to offer */
  }
}

const FONT_FILTERS = [{ name: "Fonts", extensions: ["ttf", "otf", "ttc", "woff", "woff2"] }];

const FontDownload: DialogComponent = ({ editor, close }) => {
  const list = useAsync(() => rows(editor), []);
  const [dontShow, setDontShow] = useState(!fontNoticeOn());
  const [error, setError] = useState<string | null>(null);
  const fonts = list.data ?? [];
  const addFont = async () => {
    try {
      const path = await editor.host.files?.open({ filters: FONT_FILTERS });
      if (editor.host.files && !path) return;
      await engine(editor, "font.add", path ? { path } : {});
      close();
    } catch (e) {
      setError(errorText(e));
    }
  };
  const mac = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);
  return (
    <Sheet
      title="Get the Missing Fonts"
      size="md"
      onCancel={close}
      cancelLabel="Close"
      error={error ?? list.error}
      start={<Check checked={dontShow} onChange={(v) => (setDontShow(v), setFontNotice(!v))} label="Don't show this again" />}
    >
      {list.loading ? (
        <div className="kdxb-loading">Looking for fonts…</div>
      ) : fonts.length === 0 ? (
        <p className="kdxb-note">None of the fonts this document is missing can be downloaded free of charge from their publisher.</p>
      ) : (
        <>
          <p style={{ margin: "4px 2px 0", fontWeight: 600 }}>
            {fonts.length} missing {fonts.length === 1 ? "font can" : "fonts can"} be downloaded
          </p>
          <p className="kdxb-note">Text in a missing font is shown in another font, so it may not look as it was written. The downloads are free of charge.</p>
          {groups(fonts).map((g) => (
            <Section key={g.url + g.publisher}>
              <div className="kdxb-row">
                <span className="kdxb-row-label">
                  <strong>{g.fonts.join(", ")}</strong>
                  <small>
                    Shown as {g.shownAs.join(", ")} · {g.publisher}
                  </small>
                  {g.restricted && <small>Its licence limits who may use it: read the terms first.</small>}
                </span>
                <span className="kdxb-row-control">
                  <Btn variant="primary" size="small" onClick={() => editor.host.openLink?.(g.url)} disabled={!editor.host.openLink}>
                    Download
                  </Btn>
                </span>
              </div>
            </Section>
          ))}
          <p className="kdxb-note">Fonts come with licence terms. Read the publisher's terms on the download page: following them is up to you.</p>
          <Section title="Then add it to Key">
            <div className="kdxb-row">
              <span className="kdxb-row-label">1 · Download the font. If it comes as a .zip file, unpack it.</span>
            </div>
            <div className="kdxb-row">
              <span className="kdxb-row-label">2 · Pick the font files</span>
              <span className="kdxb-row-control">
                <Btn size="small" onClick={addFont}>Add Font…</Btn>
              </span>
            </div>
          </Section>
          {mac && <p className="kdxb-note">Or install it for every app: double-click each font file and choose Install in Font Book, then reopen the document.</p>}
        </>
      )}
    </Sheet>
  );
};

dialog("fontDownload", FontDownload);
