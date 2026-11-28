// The status bar: page X of Y, word count, proofing, language, Track Changes, missing fonts on
// the left; Focus, the view buttons and the zoom slider on the right. Right-click chooses which
// items show (Word's Customize Status Bar).
import { useRef, useState } from "react";
import { Icon, type IconName } from "../icons";
import { useEditor, useEditorState } from "../state/editor";
import { MenuPopover } from "./Menu";
import type { MenuItem } from "./model";
import { tipProps } from "./tooltip";
import { remember, remembered, runCommand } from "./util";

const ITEMS: [string, string][] = [
  ["page", "Page Number"], ["words", "Word Count"], ["proofing", "Spelling and Grammar Check"], ["language", "Language"],
  ["track", "Track Changes"], ["fonts", "Missing Fonts"], ["focus", "Focus"], ["views", "View Shortcuts"], ["zoom", "Zoom Slider"], ["zoomPct", "Zoom"],
];

/** Word's zoom slider: 10 %–100 % on the left half, 100 %–500 % on the right. */
export const sliderToZoom = (t: number) => Math.round(t <= 0.5 ? 10 + (t / 0.5) * 90 : 100 + ((t - 0.5) / 0.5) * 400);
export const zoomToSlider = (pct: number) => (pct <= 100 ? ((Math.max(10, pct) - 10) / 90) * 0.5 : 0.5 + ((Math.min(500, pct) - 100) / 400) * 0.5);

const LANG_NAMES: Record<string, string> = { "en-US": "English (US)", "en-GB": "English (UK)", "de-DE": "German", "fr-FR": "French", "es-ES": "Spanish", "it-IT": "Italian", "nl-NL": "Dutch", "pl-PL": "Polish", "pt-BR": "Portuguese (Brazil)" };

function Item({ label, icon, onClick, tip, pressed, children }: { label?: string; icon?: IconName; onClick?: () => void; tip?: string; pressed?: boolean; children?: React.ReactNode }) {
  return (
    <button type="button" className={`kd-status-item${pressed ? " is-on" : ""}`} onMouseDown={(e) => e.preventDefault()} onClick={onClick} aria-pressed={pressed} {...tipProps(tip ? { title: tip } : null)}>
      {icon ? <Icon name={icon} size={13} /> : null}
      {label ? <span>{label}</span> : null}
      {children}
    </button>
  );
}

export function StatusBar() {
  const editor = useEditor();
  const [shown, setShown] = useState<Record<string, boolean>>(() => remembered("statusItems", Object.fromEntries(ITEMS.map(([k]) => [k, k !== "fonts"]))));
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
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
  const slider = useRef<HTMLDivElement>(null);
  const on = (k: string) => shown[k] !== false;
  const setZoom = (pct: number) => void runCommand(editor, "view.zoom", { value: Math.max(10, Math.min(500, Math.round(pct))) });
  const drag = (e: React.PointerEvent) => {
    const el = slider.current;
    if (!el) return;
    const at = (x: number) => {
      const r = el.getBoundingClientRect();
      const t = Math.max(0, Math.min(1, (x - r.left) / r.width));
      // Snap to 100 % near the middle.
      setZoom(Math.abs(t - 0.5) < 0.02 ? 100 : sliderToZoom(t));
    };
    el.setPointerCapture(e.pointerId);
    at(e.clientX);
    const move = (ev: PointerEvent) => at(ev.clientX);
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  };
  const menu: MenuItem[] = [
    { kind: "heading", label: "Customize Status Bar" },
    ...ITEMS.map(([k, label]): MenuItem => ({
      cmd: "ui.statusItem", label, checked: () => on(k),
      action: () => {
        const next = { ...shown, [k]: !on(k) };
        setShown(next);
        remember("statusItems", next);
      },
    })),
  ];
  return (
    <div
      className="kd-status"
      role="status"
      onContextMenu={(e) => {
        e.preventDefault();
        setMenuAt({ x: e.clientX, y: e.clientY });
      }}
    >
      <div className="kd-status-side">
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
        {on("fonts") && missing ? <Item icon="missingFonts" label={`${missing} missing font${missing === 1 ? "" : "s"}`} tip="Fonts in this document that aren't installed" onClick={() => void runCommand(editor, "ui.dialog", { name: "missingFonts" })} /> : null}
      </div>
      <div className="kd-status-side kd-status-end">
        {on("focus") && <Item icon="focusMode" label="Focus" pressed={mode === "focus"} tip="Focus" onClick={() => void runCommand(editor, "view.focus")} />}
        {on("views") && (
          <span className="kd-status-views">
            <Item icon="readMode" pressed={mode === "read"} tip="Read Mode" onClick={() => void runCommand(editor, "view.readMode")} />
            <Item icon="printLayout" pressed={mode === "print"} tip="Print Layout" onClick={() => void runCommand(editor, "view.printLayout")} />
            <Item icon="webLayout" pressed={mode === "web"} tip="Web Layout" onClick={() => void runCommand(editor, "view.webLayout")} />
          </span>
        )}
        {on("zoom") && (
          <span className="kd-zoom">
            <button type="button" className="kd-zoom-step" aria-label="Zoom Out" onMouseDown={(e) => e.preventDefault()} onClick={() => setZoom(zoom - 10)}>
              <Icon name="minus" size={11} />
            </button>
            <div
              ref={slider}
              className="kd-zoom-track"
              role="slider"
              aria-label="Zoom"
              aria-valuemin={10}
              aria-valuemax={500}
              aria-valuenow={zoom}
              tabIndex={-1}
              onPointerDown={drag}
              onDoubleClick={() => setZoom(100)}
            >
              <span className="kd-zoom-mid" />
              <span className="kd-zoom-thumb" style={{ left: `${zoomToSlider(zoom) * 100}%` }} />
            </div>
            <button type="button" className="kd-zoom-step" aria-label="Zoom In" onMouseDown={(e) => e.preventDefault()} onClick={() => setZoom(zoom + 10)}>
              <Icon name="plus" size={11} />
            </button>
          </span>
        )}
        {on("zoomPct") && <Item label={`${zoom}%`} tip="Zoom" onClick={() => void runCommand(editor, "ui.dialog", { name: "zoom" })} />}
      </div>
      {menuAt && <MenuPopover anchor={menuAt} spec={menu} onClose={() => setMenuAt(null)} label="Status Bar" />}
    </div>
  );
}
