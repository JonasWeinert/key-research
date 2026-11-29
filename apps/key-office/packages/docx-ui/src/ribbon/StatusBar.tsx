// The status bar: page X of Y, word count, proofing, language, Track Changes, missing fonts on
// the left; Citations (their count; shows the pane), Focus, the view buttons and the zoom slider
// on the right. Right-click chooses which items show (Word's Customize Status Bar). The frame is
// the office kit's.
import { StatusBarFrame, StatusItem as Item, ZoomSlider } from "@key/office-kit/ribbon/status";
import { runCommand } from "@key/office-kit/ribbon/util";
import { CitationsStatusItem } from "@key/office-kit/citations";
import { useEditor, useEditorState } from "../state/editor";

export { sliderToZoom, zoomToSlider } from "@key/office-kit/ribbon/status";

const ITEMS: [string, string][] = [
  ["page", "Page Number"], ["words", "Word Count"], ["proofing", "Spelling and Grammar Check"], ["language", "Language"],
  ["track", "Track Changes"], ["fonts", "Missing Fonts"], ["citations", "Citations"], ["focus", "Focus"], ["views", "View Shortcuts"], ["zoom", "Zoom Slider"], ["zoomPct", "Zoom"],
];

const LANG_NAMES: Record<string, string> = { "en-US": "English (US)", "en-GB": "English (UK)", "de-DE": "German", "fr-FR": "French", "es-ES": "Spanish", "it-IT": "Italian", "nl-NL": "Dutch", "pl-PL": "Polish", "pt-BR": "Portuguese (Brazil)" };

export function StatusBar() {
  const editor = useEditor();
  const page = useEditorState((s) => (s.selection.caret?.page ?? 0) + 1);
  const pages = useEditorState((s) => s.pages.length);
  const stats = useEditorState((s) => s.format.extra?.stats as { words?: number; chars?: number; selectedWords?: number } | undefined);
  const words = stats?.words;
  const selectedWords = useEditorState((s) => (s.selection.collapsed || !s.selection.text ? null : s.selection.text.trim().split(/\s+/).filter(Boolean).length));
  const issues = useEditorState((s) => s.format.extra?.proofingIssues as number | undefined);
  const lang = useEditorState((s) => s.format.lang);
  const track = useEditorState((s) => !!s.commands["review.trackChanges"]?.checked);
  const missing = useEditorState((s) => s.format.extra?.missingFonts as number | undefined);
  const mode = useEditorState((s) => s.view.mode);
  const zoom = useEditorState((s) => Math.round((s.view.zoom ?? 1) * 100));
  const setZoom = (pct: number) => void runCommand(editor, "view.zoom", { value: Math.max(10, Math.min(500, Math.round(pct))) });
  return (
    <StatusBarFrame
      items={ITEMS}
      hidden={["fonts"]}
      start={(on) => (
        <>
          {on("page") && <Item label={`Page ${page} of ${pages}`} tip="Go To" onClick={() => void runCommand(editor, "ui.dialog", { name: "goto" })} />}
          {on("words") && (
            <Item
              label={selectedWords != null && words != null ? `${selectedWords} of ${words.toLocaleString()} words` : words != null ? `${words.toLocaleString()} words` : selectedWords != null ? `${selectedWords} words selected` : "Word Count"}
              tip="Word Count"
              onClick={() => void runCommand(editor, "ui.dialog", { name: "wordCount" })}
            />
          )}
          {on("proofing") && <Item icon={issues ? "proofingIssues" : "proofingOk"} tip={issues ? `${issues} proofing issues: check spelling and grammar` : "No proofing errors"} onClick={() => void runCommand(editor, "review.spelling")} />}
          {on("language") && <Item label={lang ? (LANG_NAMES[lang] ?? lang) : "Language"} tip="Set the proofing language" onClick={() => void runCommand(editor, "ui.dialog", { name: "language" })} />}
          {on("track") && <Item label={`Track Changes: ${track ? "On" : "Off"}`} pressed={track} tip="Track Changes" onClick={() => void runCommand(editor, "review.trackChanges")} />}
          {on("fonts") && missing ? <Item icon="missingFonts" label={`${missing} missing font${missing === 1 ? "" : "s"}`} tip="Fonts in this document that aren't installed" onClick={() => void runCommand(editor, "ui.dialog", { name: "fontDownload" })} /> : null}
        </>
      )}
      end={(on) => (
        <>
          {on("citations") && <CitationsStatusItem />}
          {on("focus") && <Item icon="focusMode" label="Focus" pressed={mode === "focus"} tip="Focus" onClick={() => void runCommand(editor, "view.focus")} />}
          {on("views") && (
            <span className="kr-status-views">
              <Item icon="readMode" pressed={mode === "read"} tip="Read Mode" onClick={() => void runCommand(editor, "view.readMode")} />
              <Item icon="printLayout" pressed={mode === "print"} tip="Print Layout" onClick={() => void runCommand(editor, "view.printLayout")} />
              <Item icon="webLayout" pressed={mode === "web"} tip="Web Layout" onClick={() => void runCommand(editor, "view.webLayout")} />
            </span>
          )}
          {on("zoom") && <ZoomSlider zoom={zoom} setZoom={setZoom} />}
          {on("zoomPct") && <Item label={`${zoom}%`} tip="Zoom" onClick={() => void runCommand(editor, "ui.dialog", { name: "zoom" })} />}
        </>
      )}
    />
  );
}
