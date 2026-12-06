// R8: the Highlights view's Export menu. The text is Rust's (annotation.export: grouped by source,
// each quote with its citation in the workspace's style through the cite.processor seam, then the
// references); this copies it, saves it as Markdown or HTML, or puts it into an open document or
// note through the documents.insertTargets seam (a Word document as DOCX, F7).
import { useState } from "react";
import { libraryAction, type AnnotationExport } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { downloadText, Popover } from "../../../apps/key-office/apps/key/src/renderer/shell-kit";
import { useInsertPlaces, type InsertPlace } from "../../../apps/key-office/apps/key/src/renderer/contributions/insert-targets";
import { announce } from "../../../apps/key-office/apps/key/src/renderer/a11y";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";

/** The places an export can go: those that take HTML or text (not LaTeX, not a file the engine writes). */
const TAKES = new Set(["docx", "note", "generic", "googleDocs", "wordDesktop", "libreOffice"]);

/** Copies HTML and plain text together (pasting into a document keeps the formatting). */
async function copyRich(html: string, text: string) {
  let written = false;
  const onCopy = (event: ClipboardEvent) => {
    if (!event.clipboardData) return;
    event.preventDefault();
    event.clipboardData.setData("text/plain", text);
    event.clipboardData.setData("text/html", html);
    written = true;
  };
  document.addEventListener("copy", onCopy, true);
  try {
    document.execCommand("copy");
  } finally {
    document.removeEventListener("copy", onCopy, true);
  }
  if (!written) await navigator.clipboard.writeText(text);
}

/** What one export does with the text: its words for the announcement. */
export async function deliver(out: AnnotationExport, how: "copy" | "markdown" | "html" | InsertPlace, workspaceId: string): Promise<string> {
  const what = out.count === 1 ? "1 highlight" : `${out.count} highlights`;
  if (how === "copy") {
    await copyRich(out.html, out.text);
    return `Copied ${what}${out.cited ? " with citations" : ""}`;
  }
  if (how === "markdown") {
    downloadText("Highlights.md", out.markdown, "text/markdown");
    return `Saved ${what} as Markdown`;
  }
  if (how === "html") {
    downloadText("Highlights.html", `<!doctype html><meta charset="utf-8"><title>Highlights</title>\n${out.html}`, "text/html");
    return `Saved ${what} as HTML`;
  }
  return how.run({ target: how.target, marker: "", bookmark: "", link: "", html: out.html, text: out.text }, { workspaceId });
}

/** The Export button: the chosen highlights, or every one shown when none is chosen. */
export function HighlightsExport({ workspaceId, ids, onError }: { workspaceId: string; ids: string[]; onError(message: string): void }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [busy, setBusy] = useState(false);
  const places = useInsertPlaces().filter((place) => TAKES.has(place.target));
  const run = async (how: "copy" | "markdown" | "html" | InsertPlace) => {
    setAnchor(null);
    setBusy(true);
    try {
      if (typeof how !== "string") await how.prepare?.();
      const out = await libraryAction("annotation.export", { workspaceId, ids });
      announce(await deliver(out, how, workspaceId));
    } catch (e) {
      onError(`Could not export the highlights: ${String(e).replace(/^Error: /, "")}`);
    } finally {
      setBusy(false);
    }
  };
  const label = `Export ${ids.length === 1 ? "1 highlight" : `${ids.length} highlights`}`;
  return (
    <>
      <button type="button" className="kx-highlights-toggle" aria-haspopup="dialog" aria-expanded={!!anchor} disabled={!ids.length || busy} title={label} onClick={(e) => setAnchor(e.currentTarget)}>
        <Icon name="export" size={13} />
        Export
      </button>
      {anchor && (
        <Popover anchor={anchor} onClose={() => setAnchor(null)} label={label} width={260}>
          <button type="button" onClick={() => void run("copy")}>
            Copy with citations
          </button>
          <button type="button" onClick={() => void run("markdown")}>
            Save as Markdown…
          </button>
          <button type="button" onClick={() => void run("html")}>
            Save as HTML…
          </button>
          {places.map((place) => (
            <button key={place.id} type="button" title={place.detail} onClick={() => void run(place)}>
              Insert into {place.label}
            </button>
          ))}
        </Popover>
      )}
    </>
  );
}
