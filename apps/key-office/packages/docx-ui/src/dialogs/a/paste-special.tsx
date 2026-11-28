// Home › Paste › Paste Special… (`pasteSpecial`): the formats the clipboard can be pasted as, with
// what each does. OK runs `edit.pasteSpecial {as, text?, html?, rtf?, picture?, privateClipboard?}`.
// Opened by the engine's request, the props carry `formats` and the clipboard payload; opened from
// the ribbon, the dialog reads the clipboard itself and asks the engine which formats apply.
import { useEffect, useState } from "react";
import { registerDialog, type DialogComponent } from "../../state/editor";
import { arr, errorText, Note, obj, Radios, Section, Sheet, str } from "../shared";
import { runForValue } from "./insert-util";

const FORMAT_LABELS: Record<string, string> = {
  formatted: "Formatted Text",
  rtf: "Rich Text Format (RTF)",
  html: "HTML Format",
  picture: "Picture",
  text: "Unformatted Text",
};
const HINTS: Record<string, string> = {
  formatted: "Keeps the fonts and formatting of the copied text.",
  rtf: "Reads the clipboard's rich text and keeps its formatting.",
  html: "Reads the clipboard's web content and keeps its formatting.",
  picture: "Pastes the clipboard's picture.",
  text: "Drops all formatting and pastes plain text.",
};
const PAYLOAD_KEYS = ["text", "html", "rtf", "picture"] as const;

type Payload = Partial<Record<(typeof PAYLOAD_KEYS)[number], string>> & { privateClipboard?: boolean };

function payloadOf(props: Record<string, unknown> | undefined): Payload {
  const p: Payload = {};
  for (const k of PAYLOAD_KEYS) if (typeof props?.[k] === "string") p[k] = props[k] as string;
  if (typeof props?.privateClipboard === "boolean") p.privateClipboard = props.privateClipboard;
  return p;
}

function base64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** The system clipboard's text, HTML and picture (what the browser lets the page read). */
async function readClipboard(): Promise<Payload> {
  const p: Payload = {};
  try {
    for (const item of await navigator.clipboard.read()) {
      if (item.types.includes("text/html") && !p.html) p.html = await (await item.getType("text/html")).text();
      if (item.types.includes("text/plain") && !p.text) p.text = await (await item.getType("text/plain")).text();
      if (item.types.includes("text/rtf") && !p.rtf) p.rtf = await (await item.getType("text/rtf")).text();
      const image = item.types.find((t) => t.startsWith("image/"));
      if (image && !p.picture) p.picture = base64(new Uint8Array(await (await item.getType(image)).arrayBuffer()));
    }
  } catch {
    try {
      p.text = await navigator.clipboard.readText();
    } catch {
      /* no clipboard access */
    }
  }
  return p;
}

const PasteSpecialDialog: DialogComponent = ({ editor, props, close }) => {
  const given = Array.isArray(props?.formats) ? (props!.formats as unknown[]).map((f) => (typeof f === "string" ? f : str(obj(f).id))).filter(Boolean) : null;
  const [formats, setFormats] = useState<string[] | null>(given);
  const [payload, setPayload] = useState<Payload>(() => payloadOf(props));
  const [choice, setChoice] = useState(0);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (given) {
      setFormats(given);
      setPayload(payloadOf(props));
      return;
    }
    void (async () => {
      try {
        const clip = await readClipboard();
        setPayload(clip);
        // Without `as` the command lists the formats (its dialog request is dropped).
        const answer = obj(await runForValue(editor, "edit.pasteSpecial", clip));
        setFormats(arr(answer.formats).map((f) => (typeof f === "string" ? f : str(obj(f).id))).filter(Boolean));
      } catch (e) {
        setError(errorText(e));
        setFormats([]);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props]);
  const chosen = formats?.[choice];
  return (
    <Sheet
      title="Paste Special"
      width={440}
      onOk={
        formats && formats.length
          ? async () => {
              if (!chosen) return;
              await editor.run("edit.pasteSpecial", { ...payload, as: chosen });
              close();
            }
          : undefined
      }
      okDisabled={!chosen}
      cancelLabel={formats && !formats.length ? "Close" : "Cancel"}
      close={close}
      error={error}
      name="pasteSpecial"
    >
      {formats === null ? (
        <Note>Reading the clipboard…</Note>
      ) : formats.length === 0 ? (
        <Note>The clipboard is empty.</Note>
      ) : (
        <>
          <Section title="Paste as:">
            <div className="kdx-pad">
              <Radios value={choice} options={formats.map((f, i) => [i, FORMAT_LABELS[f] ?? f] as [number, string])} onChange={setChoice} />
            </div>
          </Section>
          {chosen && (
            <Section title="Result" plain>
              <Note>{HINTS[chosen] ?? HINTS.text}</Note>
            </Section>
          )}
        </>
      )}
    </Sheet>
  );
};

registerDialog("pasteSpecial", PasteSpecialDialog);
