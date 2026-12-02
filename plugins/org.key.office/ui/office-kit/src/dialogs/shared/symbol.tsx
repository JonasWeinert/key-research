// Symbol, every editor's: a font's characters in a grid with a Subset jump, recently used symbols
// and the character code, and (when the editor has them) a Special Characters page. Insert keeps the
// dialog open. What the font box offers, which characters a font has, how a symbol is inserted and
// where recent symbols are kept come from the editor's binding. Opened from another dialog (Define
// New Bullet → Symbol…) with `onResult`, OK hands back `{char, font}` instead.
import { useEffect, useMemo, useRef, useState } from "react";
import type { DialogComponent, EditorController, EditorRegistry } from "../../state/editor";
import { Combo, Field, Grid, Select, Sheet, str, TextInput, type ChildProps } from "../index";
import "./insert.css";

export const SUBSETS: [string, number, number][] = [
  ["Basic Latin", 0x0020, 0x007f],
  ["Latin-1 Supplement", 0x0080, 0x00ff],
  ["Latin Extended-A", 0x0100, 0x017f],
  ["Latin Extended-B", 0x0180, 0x024f],
  ["IPA Extensions", 0x0250, 0x02af],
  ["Spacing Modifier Letters", 0x02b0, 0x02ff],
  ["Combining Diacritical Marks", 0x0300, 0x036f],
  ["Greek and Coptic", 0x0370, 0x03ff],
  ["Cyrillic", 0x0400, 0x052f],
  ["Armenian", 0x0530, 0x058f],
  ["Hebrew", 0x0590, 0x05ff],
  ["Arabic", 0x0600, 0x06ff],
  ["Devanagari", 0x0900, 0x097f],
  ["Thai", 0x0e00, 0x0e7f],
  ["Georgian", 0x10a0, 0x10ff],
  ["Hangul Jamo", 0x1100, 0x11ff],
  ["Phonetic Extensions", 0x1d00, 0x1dbf],
  ["Latin Extended Additional", 0x1e00, 0x1eff],
  ["Greek Extended", 0x1f00, 0x1fff],
  ["General Punctuation", 0x2000, 0x206f],
  ["Superscripts and Subscripts", 0x2070, 0x209f],
  ["Currency Symbols", 0x20a0, 0x20cf],
  ["Letterlike Symbols", 0x2100, 0x214f],
  ["Number Forms", 0x2150, 0x218f],
  ["Arrows", 0x2190, 0x21ff],
  ["Mathematical Operators", 0x2200, 0x22ff],
  ["Miscellaneous Technical", 0x2300, 0x23ff],
  ["Enclosed Alphanumerics", 0x2460, 0x24ff],
  ["Box Drawing", 0x2500, 0x257f],
  ["Block Elements", 0x2580, 0x259f],
  ["Geometric Shapes", 0x25a0, 0x25ff],
  ["Miscellaneous Symbols", 0x2600, 0x26ff],
  ["Dingbats", 0x2700, 0x27bf],
  ["Supplemental Arrows", 0x27f0, 0x27ff],
  ["Braille Patterns", 0x2800, 0x28ff],
  ["Supplemental Mathematical Operators", 0x2a00, 0x2aff],
  ["CJK Symbols and Punctuation", 0x3000, 0x303f],
  ["Hiragana", 0x3040, 0x309f],
  ["Katakana", 0x30a0, 0x30ff],
  ["CJK Unified Ideographs", 0x4e00, 0x9fff],
  ["Hangul Syllables", 0xac00, 0xd7af],
  ["Private Use Area", 0xe000, 0xf8ff],
  ["Alphabetic Presentation Forms", 0xfb00, 0xfb4f],
  ["Halfwidth and Fullwidth Forms", 0xff00, 0xffef],
  ["Specials", 0xfff0, 0xffff],
  ["Mathematical Alphanumeric Symbols", 0x1d400, 0x1d7ff],
  ["Emoji and Pictographs", 0x1f300, 0x1faff],
];

/** A Special Characters row: name, character, and the command that inserts it (else the binding's `insert`). */
export type SpecialCharacter = [string, string, string | null];

export interface RecentSymbol {
  ch: string;
  font: string;
}
const RECENT_MAX = 20;

/** Where a binding keeps per-viewer conveniences (recent symbols). */
export interface PrefStore {
  load<T>(key: string, fallback: T): T;
  save(key: string, value: unknown): void;
}

/** Puts `ch` in `font` first in the recent symbols. */
export function rememberRecent(prefs: PrefStore, ch: string, font: string): void {
  const list = prefs.load<RecentSymbol[]>("recentSymbols", []).filter((r) => !(r.ch === ch && r.font === font));
  list.unshift({ ch, font });
  prefs.save("recentSymbols", list.slice(0, RECENT_MAX));
}

export const subsetOf = (cp: number) => SUBSETS.find(([, a, b]) => cp >= a && cp <= b)?.[0];
const hex = (cp: number) => cp.toString(16).toUpperCase().padStart(4, "0");
export const usableCodePoint = (cp: number) => !(cp < 0x20 || (cp >= 0x7f && cp < 0xa0) || (cp >= 0xd800 && cp <= 0xdfff));
const invisible = (ch: string) => /\s/.test(ch) || ["­", "​", "⁠"].includes(ch);

/** Every code point the subsets cover: the grid when the host can't list a font's characters. */
export const ALL_SUBSET_CHARS: number[] = SUBSETS.flatMap(([, a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i)).filter(usableCodePoint);

/** `Mod+Shift+-` → `⌘⇧-` on macOS. */
export function shortcutText(s: string): string {
  if (!s) return "";
  const mac = typeof navigator === "undefined" || /Mac/.test(navigator.platform);
  if (!mac) return s.replace(/Mod/g, "Ctrl");
  return s
    .split("+")
    .map((k) => ({ Mod: "⌘", Shift: "⇧", Alt: "⌥", Ctrl: "⌃", Space: "Space" })[k] ?? k)
    .join("");
}

/** What an editor's Symbol dialog can do. */
export interface SymbolBinding {
  /** The font box's families; without, the box is left out and symbols go in the text's font. */
  fonts?: (editor: EditorController) => Promise<string[]>;
  /** The font of the text at the selection ("(normal text)"). */
  textFont: (editor: EditorController) => Promise<string>;
  /** A font's characters, sorted (ALL_SUBSET_CHARS when it can't tell). */
  chars?: (editor: EditorController, family: string) => Promise<number[]>;
  /** The Special Characters page's rows; without, the page is left out. */
  special?: SpecialCharacter[];
  /** Inserts `char` (in `font`, "" for the text's). */
  insert: (editor: EditorController, char: string, font: string) => Promise<void>;
  /** Where recent symbols are kept. */
  prefs: PrefStore;
}

const COLS = 16;
const CELL = 34;
const ROWS_SHOWN = 7;

function GlyphGrid({ chars, font, selected, onSelect, onActivate, reveal }: { chars: number[]; font: string; selected: number | null; onSelect: (cp: number) => void; onActivate: (cp: number) => void; reveal: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const rows = Math.ceil(chars.length / COLS);
  const at = selected === null ? -1 : chars.indexOf(selected);
  useEffect(() => {
    const el = box.current;
    if (!el || at < 0) return;
    const row = Math.floor(at / COLS);
    if (row * CELL < el.scrollTop) el.scrollTop = row * CELL;
    else if ((row + 1) * CELL > el.scrollTop + ROWS_SHOWN * CELL) el.scrollTop = (row + 1 - ROWS_SHOWN) * CELL;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal]);
  const first = Math.max(0, Math.floor(top / CELL) - 2);
  const last = Math.min(rows, first + ROWS_SHOWN + 5);
  const cells = [];
  for (let r = first; r < last; r++)
    for (let c = 0; c < COLS; c++) {
      const i = r * COLS + c;
      if (i >= chars.length) break;
      const cp = chars[i];
      cells.push(
        <div
          key={cp}
          role="gridcell"
          aria-selected={cp === selected}
          className="kdx-glyph"
          title={`U+${hex(cp)}`}
          style={{ top: r * CELL, left: `${(c * 100) / COLS}%`, fontFamily: font ? `"${font}"` : undefined }}
          onMouseDown={() => onSelect(cp)}
          onDoubleClick={() => onActivate(cp)}
        >
          {String.fromCodePoint(cp)}
        </div>,
      );
    }
  return (
    <div
      ref={box}
      className="kdx-glyph-grid"
      role="grid"
      aria-label="Symbols"
      tabIndex={0}
      data-enter-own
      style={{ height: ROWS_SHOWN * CELL }}
      onScroll={(e) => setTop(e.currentTarget.scrollTop)}
      onKeyDown={(e) => {
        const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -COLS, ArrowDown: COLS }[e.key];
        if (step !== undefined) {
          e.preventDefault();
          const next = chars[Math.min(chars.length - 1, Math.max(0, (at < 0 ? 0 : at) + step))];
          if (next !== undefined) onSelect(next);
        } else if (e.key === "Enter" && selected !== null) {
          e.preventDefault();
          e.stopPropagation();
          onActivate(selected);
        }
      }}
    >
      <div style={{ position: "relative", height: rows * CELL }}>{cells}</div>
    </div>
  );
}

export function SymbolBody({ editor, props, close, binding }: { editor: EditorController; props?: Record<string, unknown>; close: () => void; binding: SymbolBinding }) {
  const { prefs } = binding;
  const special = binding.special;
  const picking = typeof props?.onResult === "function";
  const onResult = props?.onResult as ChildProps<{ char: string; font: string }>["onResult"];
  const recentAll = useMemo(() => prefs.load<RecentSymbol[]>("recentSymbols", []), [prefs]);
  const [recent, setRecent] = useState(recentAll);
  const [tab, setTab] = useState(picking || !special ? "symbols" : props?.tab === 1 || props?.name === "specialCharacters" ? "special" : "symbols");
  const startChar = str(props?.char) || recentAll[0]?.ch || "";
  const [font, setFont] = useState(picking ? str(props?.font) : binding.fonts ? (recentAll[0]?.font ?? "") : "");
  const [textFont, setTextFont] = useState("");
  const [selected, setSelected] = useState<number | null>(startChar ? startChar.codePointAt(0)! : null);
  const [code, setCode] = useState(startChar ? hex(startChar.codePointAt(0)!) : "");
  const [chars, setChars] = useState<number[]>(ALL_SUBSET_CHARS);
  const [reveal, setReveal] = useState(0);
  const [specialAt, setSpecial] = useState(0);
  const [fonts, setFonts] = useState<string[]>([]);
  const shownFont = font || textFont;

  useEffect(() => {
    let live = true;
    binding.fonts?.(editor).then(
      (list) => live && setFonts(list),
      () => live && setFonts([]),
    );
    return () => {
      live = false;
    };
  }, [editor, binding]);
  useEffect(() => {
    void binding.textFont(editor).then(setTextFont, () => undefined);
  }, [editor, binding]);
  // The font's characters (host query); every subset's code points when the host can't tell.
  useEffect(() => {
    let live = true;
    if (!shownFont || !binding.chars) return;
    binding
      .chars(editor, shownFont)
      .then((list) => {
        const usable = list.filter((n) => usableCodePoint(n)).sort((a, b) => a - b);
        if (live) setChars(usable.length ? usable : ALL_SUBSET_CHARS);
      })
      .catch(() => live && setChars(ALL_SUBSET_CHARS));
    return () => {
      live = false;
    };
  }, [editor, binding, shownFont]);
  useEffect(() => {
    if (selected === null || !chars.includes(selected)) {
      const first = chars.find((c) => c > 0x20) ?? chars[0];
      if (first !== undefined) choose(first);
    } else setReveal((r) => r + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chars]);

  const choose = (cp: number) => {
    setSelected(cp);
    setCode(hex(cp));
    setReveal((r) => r + 1);
  };
  const available = useMemo(() => SUBSETS.filter(([, a, b]) => chars.some((c) => c >= a && c <= b)), [chars]);
  const subset = selected === null ? null : (subsetOf(selected) ?? null);

  const insertion = (): { command: string | null; ch: string; font: string } | null => {
    if (tab === "special") {
      const s = special?.[specialAt];
      if (!s) return null;
      return { command: s[2], ch: s[1], font: "" };
    }
    if (selected === null) return null;
    return { command: null, ch: String.fromCodePoint(selected), font };
  };
  const remember = (ch: string, f: string) => {
    rememberRecent(prefs, ch, f);
    setRecent(prefs.load<RecentSymbol[]>("recentSymbols", []));
  };
  const insert = async () => {
    if (picking) {
      if (selected !== null) onResult?.({ char: String.fromCodePoint(selected), font });
      return;
    }
    const i = insertion();
    if (!i) return;
    if (i.command) await editor.run(i.command, {});
    else await binding.insert(editor, i.ch, i.font);
    remember(i.ch, i.font);
  };
  async function insertCp(cp: number) {
    if (picking) return onResult?.({ char: String.fromCodePoint(cp), font });
    const ch = String.fromCodePoint(cp);
    await binding.insert(editor, ch, font);
    remember(ch, font);
  }

  return (
    <Sheet
      title="Symbol"
      width={640}
      tabs={
        picking || !special
          ? undefined
          : [
              { id: "symbols", label: "Symbols" },
              { id: "special", label: "Special Characters" },
            ]
      }
      tab={tab}
      onTab={setTab}
      onOk={insert}
      okLabel={picking ? "OK" : "Insert"}
      okDisabled={!insertion()}
      cancelLabel={picking ? "Cancel" : "Close"}
      close={close}
      name="symbol"
    >
      {tab === "symbols" ? (
        <div className="kdx-stack" style={{ marginTop: 12 }}>
          <Grid cols={2}>
            {binding.fonts ? (
              <Field label="Font:">
                <Combo
                  value={font || "(normal text)"}
                  options={["(normal text)", ...fonts]}
                  onChange={(v) => setFont(v === "(normal text)" || v === textFont ? "" : v.trim())}
                  label="Font"
                />
              </Field>
            ) : (
              <Field label="Font:">
                <span className="kdx-muted" style={{ lineHeight: "26px" }}>
                  {textFont ? `${textFont} (normal text)` : "(normal text)"}
                </span>
              </Field>
            )}
            <Field label="Subset:">
              <Select
                value={subset && available.some(([n]) => n === subset) ? subset : null}
                options={available.map(([n]) => n)}
                onChange={(name) => {
                  const s = SUBSETS.find(([n]) => n === name);
                  const cp = s && chars.find((c) => c >= s[1] && c <= s[2]);
                  if (cp !== undefined) choose(cp);
                }}
                label="Subset"
              />
            </Field>
          </Grid>
          <GlyphGrid chars={chars} font={shownFont} selected={selected} onSelect={choose} onActivate={(cp) => (choose(cp), void insertCp(cp))} reveal={reveal} />
          {recent.length > 0 && (
            <Field label="Recently used symbols:">
              <div className="kdx-recent">
                {recent.map((r, i) => (
                  <button
                    key={i}
                    type="button"
                    className="kdx-glyph-button"
                    style={{ fontFamily: r.font || textFont ? `"${r.font || textFont}"` : undefined }}
                    title={`U+${hex(r.ch.codePointAt(0) ?? 0)}${r.font ? " · " + r.font : ""}`}
                    onClick={() => {
                      if (binding.fonts) setFont(r.font);
                      choose(r.ch.codePointAt(0) ?? 0);
                    }}
                  >
                    {r.ch}
                  </button>
                ))}
              </div>
            </Field>
          )}
          <Grid cols={3}>
            <Field label="Unicode name:">
              <span className="kdx-muted" style={{ lineHeight: "26px" }}>
                {selected !== null ? `U+${hex(selected)}` : ""}
                {subset ? ` · ${subset}` : ""}
              </span>
            </Field>
            <Field label="Character code:">
              <TextInput
                value={code}
                mono
                onChange={(v) => {
                  setCode(v);
                  const cp = parseInt(v.trim().replace(/^u\+/i, ""), 16);
                  if (Number.isFinite(cp) && chars.includes(cp)) {
                    setSelected(cp);
                    setReveal((r) => r + 1);
                  }
                }}
              />
            </Field>
            <Field label="from:">
              <Select value="unicode" options={[["unicode", "Unicode (hex)"]]} onChange={() => undefined} />
            </Field>
          </Grid>
        </div>
      ) : (
        <div
          className="kdx-special"
          role="listbox"
          aria-label="Special Characters"
          tabIndex={0}
          data-enter-own
          style={{ marginTop: 12 }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setSpecial((s) => Math.min((special?.length ?? 1) - 1, Math.max(0, s + (e.key === "ArrowDown" ? 1 : -1))));
            } else if (e.key === "Enter") {
              e.preventDefault();
              e.stopPropagation();
              void insert();
            }
          }}
        >
          <div className="kdx-special-head">
            <span />
            <span>Character</span>
            <span>Shortcut key</span>
          </div>
          {(special ?? []).map(([name, ch, command], i) => (
            <div key={name} role="option" aria-selected={i === specialAt} className="kdx-special-row" onMouseDown={() => setSpecial(i)} onDoubleClick={() => void insert()}>
              <span className="kdx-special-glyph">{invisible(ch) ? "" : ch}</span>
              <span>{name}</span>
              <kbd>{command ? shortcutText(editor.info(command)?.shortcut ?? "") : ""}</kbd>
            </div>
          ))}
        </div>
      )}
    </Sheet>
  );
}

/** Registers Symbol under `id`, and its Special Characters page under `specialId` when the binding has one. */
export function registerSymbolDialog(registry: EditorRegistry, id: string, binding: SymbolBinding, specialId?: string): void {
  const Dialog: DialogComponent = ({ editor, props, close }) => <SymbolBody editor={editor} props={props} close={close} binding={binding} />;
  registry.registerDialog(id, Dialog);
  if (specialId && binding.special) registry.registerDialog(specialId, ({ editor, props, close }) => <SymbolBody editor={editor} props={{ ...props, tab: 1 }} close={close} binding={binding} />);
}
