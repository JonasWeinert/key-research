// Insert › Symbol › More Symbols… (`symbol`) and its Special Characters page (`specialCharacters`):
// the font's characters in a grid with a Subset jump, recently used symbols and the character code;
// Insert runs `insert.symbol {char, font?}` (or the special character's own command) and keeps the
// dialog open. Opened from another dialog (Define New Bullet → Symbol…) with `onResult`, OK hands
// back `{char, font}` instead.
import { useEffect, useMemo, useRef, useState } from "react";
import { registerDialog, type DialogComponent } from "../../state/editor";
import { arr, Combo, Field, Grid, query, Select, Sheet, str, TextInput, type ChildProps } from "../shared";
import { formatState, loadPref, savePref, useFonts } from "./insert-util";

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

/** Name, character, and the command that inserts it (else `insert.symbol`). */
export const SPECIAL: [string, string, string | null][] = [
  ["Em Dash", "—", null],
  ["En Dash", "–", null],
  ["Nonbreaking Hyphen", "‑", "text.nbHyphen"],
  ["Optional Hyphen", "­", "text.optionalHyphen"],
  ["Em Space", " ", null],
  ["En Space", " ", null],
  ["1/4 Em Space", " ", null],
  ["Nonbreaking Space", " ", "text.nbsp"],
  ["Copyright", "©", null],
  ["Registered", "®", null],
  ["Trademark", "™", null],
  ["Section Mark", "§", null],
  ["Paragraph Mark", "¶", null],
  ["Ellipsis", "…", null],
  ["Single Opening Quote", "‘", null],
  ["Single Closing Quote", "’", null],
  ["Double Opening Quote", "“", null],
  ["Double Closing Quote", "”", null],
  ["No-Width Optional Break", "​", null],
  ["No-Width Non Break", "⁠", null],
];

export interface RecentSymbol {
  ch: string;
  font: string;
}
const RECENT_MAX = 20;
export function rememberSymbol(ch: string, font: string): void {
  const list = loadPref<RecentSymbol[]>("recentSymbols", []).filter((r) => !(r.ch === ch && r.font === font));
  list.unshift({ ch, font });
  savePref("recentSymbols", list.slice(0, RECENT_MAX));
}

export const subsetOf = (cp: number) => SUBSETS.find(([, a, b]) => cp >= a && cp <= b)?.[0];
const hex = (cp: number) => cp.toString(16).toUpperCase().padStart(4, "0");
const usable = (cp: number) => !(cp < 0x20 || (cp >= 0x7f && cp < 0xa0) || (cp >= 0xd800 && cp <= 0xdfff));
const invisible = (ch: string) => /\s/.test(ch) || ["­", "​", "⁠"].includes(ch);

/** Every code point the subsets cover: the grid when the host can't list a font's characters. */
const ALL_SUBSET_CHARS: number[] = SUBSETS.flatMap(([, a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i)).filter(usable);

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

const SymbolDialog: DialogComponent = ({ editor, props, close }) => {
  const picking = typeof props?.onResult === "function";
  const onResult = props?.onResult as ChildProps<{ char: string; font: string }>["onResult"];
  const recentAll = useMemo(() => loadPref<RecentSymbol[]>("recentSymbols", []), []);
  const [recent, setRecent] = useState(recentAll);
  const [tab, setTab] = useState(picking ? "symbols" : props?.tab === 1 || props?.name === "specialCharacters" ? "special" : "symbols");
  const startChar = str(props?.char) || recentAll[0]?.ch || "";
  const [font, setFont] = useState(picking ? str(props?.font) : recentAll[0]?.font ?? "");
  const [textFont, setTextFont] = useState("");
  const [selected, setSelected] = useState<number | null>(startChar ? startChar.codePointAt(0)! : null);
  const [code, setCode] = useState(startChar ? hex(startChar.codePointAt(0)!) : "");
  const [chars, setChars] = useState<number[]>(ALL_SUBSET_CHARS);
  const [reveal, setReveal] = useState(0);
  const [special, setSpecial] = useState(0);
  const fonts = useFonts(editor);
  const shownFont = font || textFont;

  useEffect(() => {
    void formatState(editor).then((st) => setTextFont(str(st.font)));
  }, [editor]);
  // The font's characters (host query); every subset's code points when the host can't tell.
  useEffect(() => {
    let live = true;
    if (!shownFont) return;
    query(editor, "font.chars", { family: shownFont })
      .then((v) => {
        const list = arr(v)
          .filter((n): n is number => typeof n === "number" && usable(n))
          .sort((a, b) => a - b);
        if (live) setChars(list.length ? list : ALL_SUBSET_CHARS);
      })
      .catch(() => live && setChars(ALL_SUBSET_CHARS));
    return () => {
      live = false;
    };
  }, [editor, shownFont]);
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
  const subset = selected === null ? null : subsetOf(selected) ?? null;

  const insertion = (): { command: string; params: Record<string, unknown>; ch: string; font: string } | null => {
    if (tab === "special") {
      const s = SPECIAL[special];
      if (!s) return null;
      return s[2] ? { command: s[2], params: {}, ch: s[1], font: "" } : { command: "insert.symbol", params: { char: s[1] }, ch: s[1], font: "" };
    }
    if (selected === null) return null;
    const ch = String.fromCodePoint(selected);
    return { command: "insert.symbol", params: font ? { char: ch, font } : { char: ch }, ch, font };
  };
  const insert = async () => {
    if (picking) {
      if (selected !== null) onResult?.({ char: String.fromCodePoint(selected), font });
      return;
    }
    const i = insertion();
    if (!i) return;
    await editor.run(i.command, i.params);
    rememberSymbol(i.ch, i.font);
    setRecent(loadPref<RecentSymbol[]>("recentSymbols", []));
  };

  return (
    <Sheet
      title="Symbol"
      width={640}
      tabs={
        picking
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
            <Field label="Font:">
              <Combo
                value={font || "(normal text)"}
                options={["(normal text)", ...fonts]}
                onChange={(v) => setFont(v === "(normal text)" || v === textFont ? "" : v.trim())}
                label="Font"
              />
            </Field>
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
                      setFont(r.font);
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
        <div className="kdx-special" role="listbox" aria-label="Special Characters" tabIndex={0} data-enter-own style={{ marginTop: 12 }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setSpecial((s) => Math.min(SPECIAL.length - 1, Math.max(0, s + (e.key === "ArrowDown" ? 1 : -1))));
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
          {SPECIAL.map(([name, ch, command], i) => (
            <div key={name} role="option" aria-selected={i === special} className="kdx-special-row" onMouseDown={() => setSpecial(i)} onDoubleClick={() => void insert()}>
              <span className="kdx-special-glyph">{invisible(ch) ? "" : ch}</span>
              <span>{name}</span>
              <kbd>{command ? shortcutText(editor.info(command)?.shortcut ?? "") : ""}</kbd>
            </div>
          ))}
        </div>
      )}
    </Sheet>
  );

  async function insertCp(cp: number) {
    if (picking) return onResult?.({ char: String.fromCodePoint(cp), font });
    const ch = String.fromCodePoint(cp);
    await editor.run("insert.symbol", font ? { char: ch, font } : { char: ch });
    rememberSymbol(ch, font);
    setRecent(loadPref<RecentSymbol[]>("recentSymbols", []));
  }
};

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

registerDialog("symbol", SymbolDialog);
registerDialog("specialCharacters", (p) => <SymbolDialog {...p} props={{ ...p.props, tab: 1 }} />);
