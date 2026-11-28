// Colour pickers: Word's theme palette (the theme's ten colours with tints and shades), the
// standard colours, recent colours and More Colors (the system colour panel), and the fixed
// highlighter palette. Swatches are document colours, so they keep their real values in both
// interface themes; they reach CSS only as `--kd-swatch` custom properties.
import { useRef, type CSSProperties } from "react";
import { Icon } from "../icons";
import { useEditorState } from "../state/editor";
import { remember, remembered } from "./util";

/** Theme colours (dk1, lt1, dk2, lt2, accent 1–6) of the engine's themes (`design.rs` THEMES). */
export const THEMES: { name: string; heading: string; body: string; accents: string[] }[] = [
  { name: "Craft", heading: "Aptos Display", body: "Aptos", accents: ["156082", "E97132", "196B24", "0F9ED5", "A02B93", "4EA72E"] },
  { name: "Studio", heading: "Georgia", body: "Georgia", accents: ["8C2F39", "C98B2E", "3E5C76", "6B8F71", "9A6FB0", "4A4A4A"] },
  { name: "Gallery", heading: "Helvetica Neue", body: "Helvetica Neue", accents: ["222222", "E63946", "457B9D", "1D3557", "A8DADC", "F4A261"] },
  { name: "Atelier", heading: "Palatino", body: "Palatino", accents: ["6D597A", "B56576", "E56B6F", "EAAC8B", "355070", "8E9AAF"] },
  { name: "Darkroom", heading: "Futura", body: "Avenir Next", accents: ["264653", "2A9D8F", "E9C46A", "F4A261", "E76F51", "5E548E"] },
  { name: "Sketchbook", heading: "Gill Sans", body: "Gill Sans", accents: ["588157", "3A5A40", "A3B18A", "DAD7CD", "344E41", "BC6C25"] },
];

export const STANDARD = ["C00000", "FF0000", "FFC000", "FFFF00", "92D050", "00B050", "00B0F0", "0070C0", "002060", "7030A0"];

export const HIGHLIGHTS: { id: string; label: string; hex: string }[] = [
  { id: "yellow", label: "Yellow", hex: "FFFF00" },
  { id: "brightGreen", label: "Bright Green", hex: "00FF00" },
  { id: "turquoise", label: "Turquoise", hex: "00FFFF" },
  { id: "pink", label: "Pink", hex: "FF00FF" },
  { id: "blue", label: "Blue", hex: "0000FF" },
  { id: "red", label: "Red", hex: "FF0000" },
  { id: "darkBlue", label: "Dark Blue", hex: "000080" },
  { id: "teal", label: "Teal", hex: "008080" },
  { id: "green", label: "Green", hex: "008000" },
  { id: "violet", label: "Violet", hex: "800080" },
  { id: "darkRed", label: "Dark Red", hex: "800000" },
  { id: "darkYellow", label: "Dark Yellow", hex: "808000" },
  { id: "gray50", label: "Gray 50%", hex: "808080" },
  { id: "gray25", label: "Gray 25%", hex: "C0C0C0" },
  { id: "black", label: "Black", hex: "000000" },
];

const NAMES: Record<string, string> = {
  C00000: "Dark Red", FF0000: "Red", FFC000: "Orange", FFFF00: "Yellow", "92D050": "Light Green", "00B050": "Green", "00B0F0": "Light Blue",
  "0070C0": "Blue", "002060": "Dark Blue", "7030A0": "Purple", FFFFFF: "White", "000000": "Black",
};

const hex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0").toUpperCase();
function mix(color: string, toward: number, amount: number): string {
  const r = parseInt(color.slice(0, 2), 16);
  const g = parseInt(color.slice(2, 4), 16);
  const b = parseInt(color.slice(4, 6), 16);
  const f = (c: number) => c + (toward - c) * amount;
  return hex(f(r)) + hex(f(g)) + hex(f(b));
}

/** Columns of the theme palette: base colour, then 4 tints/shades as Word shows them. */
export function themePalette(themeName: string | undefined): { base: string; label: string; shades: { hex: string; label: string }[] }[] {
  const t = THEMES.find((x) => x.name.toLowerCase() === (themeName ?? "").toLowerCase()) ?? THEMES[0];
  const cols = [
    { base: "FFFFFF", label: "Background 1" },
    { base: "000000", label: "Text 1" },
    { base: "E8E8E8", label: "Background 2" },
    { base: "0E2841", label: "Text 2" },
    ...t.accents.map((a, i) => ({ base: a, label: `Accent ${i + 1}` })),
  ];
  return cols.map((c) => {
    const light = c.base === "FFFFFF" || c.base === "E8E8E8";
    const dark = c.base === "000000";
    const steps: [number, number, string][] = light
      ? [[0, 0.05, "Darker 5%"], [0, 0.15, "Darker 15%"], [0, 0.25, "Darker 25%"], [0, 0.5, "Darker 50%"]]
      : dark
        ? [[255, 0.5, "Lighter 50%"], [255, 0.35, "Lighter 35%"], [255, 0.25, "Lighter 25%"], [255, 0.15, "Lighter 15%"]]
        : [[255, 0.8, "Lighter 80%"], [255, 0.6, "Lighter 60%"], [255, 0.4, "Lighter 40%"], [0, 0.25, "Darker 25%"], [0, 0.5, "Darker 50%"]];
    return { ...c, shades: steps.map(([to, a, l]) => ({ hex: mix(c.base, to, a), label: `${c.label}, ${l}` })) };
  });
}

const swatch = (h: string): CSSProperties => ({ "--kd-swatch": `#${h}` }) as CSSProperties;

function Swatch({ color, label, onPick, onHover, onLeave, current }: { color: string; label: string; onPick: () => void; onHover?: () => void; onLeave?: () => void; current?: boolean }) {
  return (
    <button
      type="button"
      data-row
      className={`kd-swatch${current ? " is-current" : ""}`}
      style={swatch(color)}
      title={label}
      aria-label={label}
      onMouseEnter={onHover}
      onMouseLeave={onLeave}
      onClick={onPick}
    />
  );
}

export interface ColorPaletteProps {
  /** Picked: `RRGGBB` (no #), `"auto"` or null (no colour). */
  onPick: (color: string | null) => void;
  /** Live preview while hovering (null ends it). */
  onPreview?: (color: string | null | undefined) => void;
  autoLabel?: string;
  noneLabel?: string;
  palette?: "theme" | "highlight";
  remember: string;
  current?: string | null;
}

/** The palette body (used in colour split buttons and the mini toolbar). */
export function ColorPalette({ onPick, onPreview, autoLabel, noneLabel, palette = "theme", remember: key, current }: ColorPaletteProps) {
  const theme = useEditorState((s) => s.commands["design.theme"]?.value as string | undefined);
  const input = useRef<HTMLInputElement>(null);
  const recent = remembered<string[]>(`recentColors`, []);
  const pick = (c: string | null) => {
    onPreview?.(undefined);
    if (c && c !== "auto" && palette === "theme") remember("recentColors", [c, ...recent.filter((r) => r !== c)].slice(0, 10));
    remember(`lastColor.${key}`, c);
    onPick(c);
  };
  const hover = (c: string | null) => () => onPreview?.(c);
  const leave = () => onPreview?.(undefined);
  const cur = current?.replace("#", "").toUpperCase();
  if (palette === "highlight") {
    return (
      <div className="kd-colors">
        <div className="kd-swatches kd-swatches-highlight">
          {HIGHLIGHTS.map((c) => (
            <Swatch key={c.id} color={c.hex} label={c.label} current={current === c.id} onHover={hover(c.id)} onLeave={leave} onPick={() => pick(c.id)} />
          ))}
        </div>
        <button type="button" data-row className="kd-menu-row" onClick={() => pick("none")}>
          <span className="kd-menu-check" />
          <Icon name="close" size={14} />
          <span className="kd-menu-label">{noneLabel ?? "No Color"}</span>
        </button>
      </div>
    );
  }
  const cols = themePalette(theme);
  return (
    <div className="kd-colors">
      {autoLabel && (
        <button type="button" data-row className="kd-menu-row" onClick={() => pick("auto")}>
          <span className="kd-menu-check">{cur === "AUTO" ? <Icon name="check" size={12} /> : null}</span>
          <span className="kd-swatch kd-swatch-auto" />
          <span className="kd-menu-label">{autoLabel}</span>
        </button>
      )}
      <div className="kd-menu-heading">Theme Colors</div>
      <div className="kd-theme-grid">
        {cols.map((c) => (
          <div key={c.label} className="kd-theme-col">
            <Swatch color={c.base} label={c.label} current={cur === c.base} onHover={hover(c.base)} onLeave={leave} onPick={() => pick(c.base)} />
            <div className="kd-theme-shades">
              {c.shades.map((s) => (
                <Swatch key={s.hex + s.label} color={s.hex} label={s.label} current={cur === s.hex} onHover={hover(s.hex)} onLeave={leave} onPick={() => pick(s.hex)} />
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="kd-menu-heading">Standard Colors</div>
      <div className="kd-swatches">
        {STANDARD.map((c) => (
          <Swatch key={c} color={c} label={NAMES[c] ?? `#${c}`} current={cur === c} onHover={hover(c)} onLeave={leave} onPick={() => pick(c)} />
        ))}
      </div>
      {recent.length > 0 && (
        <>
          <div className="kd-menu-heading">Recent Colors</div>
          <div className="kd-swatches">
            {recent.map((c) => (
              <Swatch key={c} color={c} label={NAMES[c] ?? `#${c}`} current={cur === c} onHover={hover(c)} onLeave={leave} onPick={() => pick(c)} />
            ))}
          </div>
        </>
      )}
      <div className="kd-menu-sep" />
      {noneLabel && (
        <button type="button" data-row className="kd-menu-row" onClick={() => pick(null)}>
          <span className="kd-menu-check" />
          <Icon name="close" size={14} />
          <span className="kd-menu-label">{noneLabel}</span>
        </button>
      )}
      <button type="button" data-row className="kd-menu-row" onClick={() => input.current?.click()}>
        <span className="kd-menu-check" />
        <Icon name="themeColors" size={14} />
        <span className="kd-menu-label">More Colors…</span>
      </button>
      <input
        ref={input}
        type="color"
        className="kd-hidden-input"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => pick(e.currentTarget.value.slice(1).toUpperCase())}
      />
    </div>
  );
}

/** Display hex (`#RRGGBB`) for a stored colour: theme hex, a highlight id, or null. */
export function displayColor(c: string | null | undefined): string | null {
  if (!c || c === "auto" || c === "none") return c === "auto" ? "auto" : null;
  const hl = HIGHLIGHTS.find((x) => x.id === c);
  if (hl) return `#${hl.hex}`;
  return c.startsWith("#") ? c : `#${c}`;
}
