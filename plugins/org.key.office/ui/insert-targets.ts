// Documents' places for the `documents.insertTargets` seam: each open Word document in this
// window, at its cursor. The payload goes inside a bookmark `_KeyReview_<outputId>`: a first
// insert makes an empty bookmark at the caret (`insert.bookmark`), selects its content
// (`anchor.select`) and pastes into it; "refresh from review" selects the same bookmark's content
// and pastes over it, so the bookmark stays and the content is replaced.
import type { EditorController } from "@key/docx-ui";
import { payloadHtml, type InsertPayload, type InsertPlace, type InsertTargetProvider } from "../../../apps/key-office/apps/key/src/renderer/contributions/insert-targets";
import { documentEditors, onDocumentEditors } from "./editors";

type Docx = Pick<EditorController, "run" | "client" | "apply" | "state">;

/** The DOCX document's bookmarks (`bookmarks.list`). */
async function bookmarks(editor: Docx): Promise<string[]> {
  const listed = (await editor.client.run("bookmarks.list" as never, { doc: editor.state.doc } as never).catch(() => [])) as unknown;
  const items = Array.isArray(listed) ? listed : ((listed as { bookmarks?: unknown[] })?.bookmarks ?? []);
  return items.map((b) => (typeof b === "string" ? b : String((b as { name?: string }).name ?? "")));
}

/** Puts a payload into a DOCX document inside its bookmark: a new one at the caret, or over the
 *  bookmark's content when the output is there already (refresh). Answers whether it refreshed. */
export async function placeInDocx(editor: Docx, p: InsertPayload): Promise<{ refreshed: boolean }> {
  const name = p.bookmark;
  const refreshed = (await bookmarks(editor)).includes(name);
  if (!refreshed) await editor.run("insert.bookmark", { name });
  await editor.run("anchor.select", { anchor: `bookmark:${name}`, part: "content" });
  const { patch } = (await editor.client.run("input.paste" as never, { doc: editor.state.doc, html: payloadHtml(p), text: p.text ?? undefined } as never)) as { patch: Parameters<Docx["apply"]>[0] };
  editor.apply(patch);
  return { refreshed };
}

/** The window's open Word documents as places. */
export const docxInsertTargets: InsertTargetProvider = {
  places: () =>
    documentEditors().map(
      ([viewId, editor]): InsertPlace => ({
        id: `docx:${viewId}`,
        label: editor.state.title || "Word document",
        detail: "At the cursor, kept up to date with Refresh from review",
        icon: "fileDoc",
        target: "docx",
        run: async (p) => ((await placeInDocx(editor, p)).refreshed ? "Updated in the document" : "Inserted at the cursor"),
      }),
    ),
  onChange: onDocumentEditors,
};

/** Key Cite's apps as places, once it is installed there (`office.addin.status`). */
const ADDIN_PLACES = [
  { app: "word", name: "Word", target: "wordDesktop" },
  { app: "libreoffice", name: "LibreOffice", target: "libreOffice" },
] as const;
const INSTALLED = new Set(["installed", "outdated", "pending"]);

type AddinStatus = (app: string) => Promise<{ state: string } | null | undefined>;

/**
 * Word and LibreOffice through Key Cite: insert (`review.output.insert` with `wordDesktop` or
 * `libreOffice`) leaves the output in the review's outbox (`review.output.outbox`), and the
 * add-in places it in the open document when asked (Word: From Key in the pane; Writer: Key ›
 * Insert from Key…). Listed once Key Cite is installed in that app; `refresh` checks again.
 */
export function addinInsertTargets(status: AddinStatus): InsertTargetProvider & { refresh(): Promise<void> } {
  let installed = new Set<string>();
  const listeners = new Set<() => void>();
  const refresh = async () => {
    const next = new Set<string>();
    for (const { app } of ADDIN_PLACES) {
      // A status that cannot be read (Office's main half not there yet) lists nothing.
      const s = await Promise.resolve()
        .then(() => status(app))
        .catch(() => null);
      if (s && INSTALLED.has(s.state)) next.add(app);
    }
    const changed = next.size !== installed.size || [...next].some((a) => !installed.has(a));
    installed = next;
    if (changed) listeners.forEach((l) => l());
  };
  return {
    refresh,
    places: () =>
      ADDIN_PLACES.filter((p) => installed.has(p.app)).map(
        (p): InsertPlace => ({
          id: `key-cite:${p.app}`,
          label: `${p.name} (Key Cite)`,
          detail: p.app === "word" ? "Waits in Key Cite's pane under From Key" : "Waits under Key › Insert from Key… in Writer",
          icon: "puzzle",
          target: p.target,
          run: async () => (p.app === "word" ? "Sent to Word: choose Insert under From Key in Key Cite" : "Sent to LibreOffice: choose Key › Insert from Key… in Writer"),
        }),
      ),
    onChange: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
