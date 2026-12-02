// Home › Paste › Paste Special… (`pasteSpecial`), the office kit's body bound to Word: the formats
// the clipboard can be pasted as, with what each does. OK runs `edit.pasteSpecial {as, text?, html?,
// rtf?, picture?, privateClipboard?}`. Opened by the engine's request, the props carry `formats` and
// the clipboard payload; opened from the ribbon, the dialog reads the clipboard itself and asks the
// engine which formats apply.
import { registerPasteSpecialDialog, type PasteChoices, type PasteSpecialBinding } from "@key/office-kit/dialogs/shared/paste-special";
import { docxRegistry } from "../../state/editor";
import { arr, obj, str } from "../shared";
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

const ids = (list: unknown[]) => list.map((f) => (typeof f === "string" ? f : str(obj(f).id))).filter(Boolean);
const choices = (formats: string[], payload: Payload): PasteChoices => ({
  formats: formats.map((id) => ({ id, label: FORMAT_LABELS[id] ?? id, hint: HINTS[id] ?? HINTS.text })),
  payload,
});

export const docxPasteSpecialBinding: PasteSpecialBinding = {
  given: (props) => (Array.isArray(props?.formats) ? choices(ids(props!.formats as unknown[]), payloadOf(props)) : null),
  load: async (editor) => {
    const clip = await readClipboard();
    // Without `as` the command lists the formats (its dialog request is dropped).
    const answer = obj(await runForValue(editor, "edit.pasteSpecial", clip));
    return choices(ids(arr(answer.formats)), clip);
  },
  apply: async (editor, as, payload) => void (await editor.run("edit.pasteSpecial", { ...(payload as Payload), as })),
};

registerPasteSpecialDialog(docxRegistry, "pasteSpecial", docxPasteSpecialBinding);
