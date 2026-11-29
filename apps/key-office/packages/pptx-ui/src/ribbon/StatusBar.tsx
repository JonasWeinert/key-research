// The status bar: Slide x of y, proofing and language on the left; Citations (their count; shows
// the pane), Notes, Comments, the view buttons (Normal, Slide Sorter, Reading View, Slide Show),
// the zoom slider and Fit to Window on the right. Right-click chooses which items show. The frame
// is the office kit's.
import { StatusBarFrame, StatusItem as Item, ZoomSlider } from "@key/office-kit/ribbon/status";
import { runCommand } from "@key/office-kit/ribbon/util";
import { CitationsStatusItem } from "@key/office-kit/citations";
import { useEditorState } from "@key/office-kit/state/editor";
import { useProofing } from "../proofing";
import type { ProofState } from "../proofing/state";
import { useDeck, usePptx } from "../state/controller";

const ITEMS: [string, string][] = [
  ["slide", "Slide Number"], ["proofing", "Spelling Check"], ["language", "Language"], ["citations", "Citations"], ["notes", "Notes"], ["comments", "Comments"],
  ["views", "View Shortcuts"], ["zoom", "Zoom Slider"], ["zoomPct", "Zoom"], ["fit", "Fit to Window"],
];
const LANG_NAMES: Record<string, string> = { "en-US": "English (US)", "en-GB": "English (UK)", "de-DE": "German", "fr-FR": "French", "es-ES": "Spanish", "it-IT": "Italian", "nl-NL": "Dutch", "pl-PL": "Polish", "pt-BR": "Portuguese (Brazil)" };

/** The proofing item: issues on this slide, none, or still checking (the host's `pending`). */
export function proofingItem({ proofing, on }: ProofState): { icon: "proofingIssues" | "proofingOk"; label?: string; tip: string } {
  if (!on) return { icon: "proofingOk", tip: "Check Spelling as You Type is off. Click to check the presentation." };
  const n = proofing?.marks.length ?? 0;
  if (n) return { icon: "proofingIssues", tip: `${n} proofing ${n === 1 ? "issue" : "issues"} on this slide. Click to check the presentation.` };
  if (!proofing || proofing.pending) return { icon: "proofingOk", label: "Checking…", tip: "Checking spelling…" };
  return { icon: "proofingOk", tip: "No proofing errors on this slide" };
}

export function StatusBar() {
  const editor = usePptx();
  const current = useDeck((d) => d.current);
  const count = useDeck((d) => d.slides.length);
  const selected = useDeck((d) => d.selected.length);
  const mode = useDeck((_d, c) => c.mode);
  const notes = useDeck((_d, c) => c.notes);
  const sorterSize = useDeck((_d, c) => c.sorterSize);
  const lang = useEditorState((s) => s.format.lang);
  const proof = useProofing(editor);
  const commentsOn = useEditorState((s) => s.panes.includes("comments"));
  // The zoom the slide is shown at (fit resolved), or the sorter's.
  const shown = useDeck((_d, c) => Math.round(c.shownZoom * 100));
  const zoom = mode === "sorter" ? Math.round(sorterSize / 2) : shown;
  const setZoom = (pct: number) => void runCommand(editor, "view.zoom", { value: Math.max(10, Math.min(400, Math.round(pct))) });
  return (
    <StatusBarFrame
      items={ITEMS}
      storage="key-pptx"
      start={(on) => (
        <>
          {on("slide") && <Item label={mode === "sorter" && selected > 1 ? `${selected} slides selected` : `Slide ${count ? current + 1 : 0} of ${count}`} tip="Go to a slide" onClick={() => void runCommand(editor, "view.normal")} />}
          {on("proofing") && <Item {...proofingItem(proof)} onClick={() => void runCommand(editor, "ui.dialog", { name: "spelling" })} />}
          {on("language") && <Item label={lang ? (LANG_NAMES[lang] ?? lang) : "Language"} tip="Set the proofing language" onClick={() => void runCommand(editor, "format.language")} />}
        </>
      )}
      end={(on) => (
        <>
          {on("citations") && <CitationsStatusItem />}
          {on("notes") && <Item icon="notes" label="Notes" pressed={notes && mode === "normal"} tip="Show or hide the notes under the slide" onClick={() => void runCommand(editor, "view.notesPane")} />}
          {on("comments") && <Item icon="comment" label="Comments" pressed={commentsOn} tip="Show the comments" onClick={() => void runCommand(editor, "ui.pane", { id: "comments" })} />}
          {on("views") && (
            <span className="kr-status-views">
              <Item icon="normalView" pressed={mode === "normal"} tip="Normal" onClick={() => void runCommand(editor, "view.normal")} />
              <Item icon="slideSorter" pressed={mode === "sorter"} tip="Slide Sorter" onClick={() => void runCommand(editor, "view.slideSorter")} />
              <Item icon="readingView" pressed={mode === "reading"} tip="Reading View" onClick={() => void runCommand(editor, "view.readingView")} />
              <Item icon="slideShow" tip="Slide Show from the current slide" onClick={() => void runCommand(editor, "show.fromCurrent")} />
            </span>
          )}
          {on("zoom") && <ZoomSlider zoom={zoom} setZoom={setZoom} />}
          {on("zoomPct") && <Item label={`${zoom}%`} tip="Zoom" onClick={() => void runCommand(editor, "ui.dialog", { name: "zoom" })} />}
          {on("fit") && <Item icon="fitWindow" tip="Fit slide to current window" onClick={() => void runCommand(editor, "view.fit")} />}
        </>
      )}
    />
  );
}
