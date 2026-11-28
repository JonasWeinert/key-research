// Helpers for the Insert dialogs (Date and Time, Field, Symbol, Columns, Drop Cap, Chart, SmartArt…).
import { useEffect, useState } from "react";
import type { EditorController } from "../../state/editor";
import { arr, obj, query, str } from "../shared";
import "./insert.css";

// ── Date pictures (Word's `\@` switch), as the engine formats them (cmd/insert/items.rs) ─────────
const NAMES = {
  en: {
    months: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
    days: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
  },
  pt: {
    months: ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"],
    days: ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"],
  },
};

/** Formats `date` with a Word date picture in `lang` (`en-US` or `pt-BR`). */
export function formatDate(picture: string, lang = "en-US", date = new Date()): string {
  const names = lang.toLowerCase().startsWith("pt") ? NAMES.pt : NAMES.en;
  const y = date.getFullYear();
  const m = date.getMonth() + 1;
  const d = date.getDate();
  const hh = date.getHours();
  const mm = date.getMinutes();
  const ss = date.getSeconds();
  const month = names.months[m - 1];
  const day = names.days[date.getDay()];
  const p2 = (n: number) => String(n).padStart(2, "0");
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  const chars = [...picture];
  let out = "";
  let i = 0;
  while (i < chars.length) {
    const c = chars[i];
    if (c === "'" && chars[i + 1] === "'") {
      out += "'";
      i += 2;
      continue;
    }
    if (c === "'") {
      i++;
      while (i < chars.length) {
        const q = chars[i++];
        if (q !== "'") out += q;
        else if (chars[i] === "'") {
          out += "'";
          i++;
        } else break;
      }
      continue;
    }
    if (chars.slice(i, i + 5).join("").toLowerCase() === "am/pm") {
      out += hh < 12 ? "AM" : "PM";
      i += 5;
      continue;
    }
    let n = 1;
    while (chars[i + n] === c) n++;
    switch (c) {
      case "y":
      case "Y":
        out += n >= 4 ? String(y).padStart(4, "0") : p2(y % 100);
        break;
      case "M":
        out += n >= 4 ? month : n === 3 ? month.slice(0, 3) : n === 2 ? p2(m) : String(m);
        break;
      case "d":
      case "D":
        out += n >= 4 ? day : n === 3 ? day.slice(0, 3) : n === 2 ? p2(d) : String(d);
        break;
      case "H":
        out += n >= 2 ? p2(hh) : String(hh);
        break;
      case "h":
        out += n >= 2 ? p2(h12) : String(h12);
        break;
      case "m":
        out += n >= 2 ? p2(mm) : String(mm);
        break;
      case "s":
        out += n >= 2 ? p2(ss) : String(ss);
        break;
      case "a":
      case "A":
        out += hh < 12 ? "AM" : "PM";
        break;
      default:
        out += c.repeat(n);
    }
    i += n;
  }
  return out;
}

// ── Per-viewer conveniences (recent symbols, the default date format) ───────────────────────────
export function loadPref<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem("key-docx:" + key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
export function savePref(key: string, value: unknown): void {
  try {
    localStorage.setItem("key-docx:" + key, JSON.stringify(value));
  } catch {
    /* storage unavailable: the preference lasts for this dialog only */
  }
}

// ── Engine state ───────────────────────────────────────────────────────────────────────────────
/** Font families for font boxes (`query.fonts`), sorted. */
export function useFonts(editor: EditorController): string[] {
  const [fonts, setFonts] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    editor.client
      .run("query.fonts", {})
      .then((list) => live && setFonts([...new Set(list.map((f) => f.family))].sort((a, b) => a.localeCompare(b))))
      .catch(() => live && setFonts([]));
    return () => {
      live = false;
    };
  }, [editor]);
  return fonts;
}

/** The selection's formatting (`format.state`). */
export async function formatState(editor: EditorController): Promise<Record<string, unknown>> {
  try {
    return obj(await query(editor, "format.state"));
  } catch {
    return {};
  }
}

/** Places a link can go to in this document (`link.targets`). */
export interface LinkTargets {
  headings: { block: number; level: number; text: string }[];
  bookmarks: string[];
}
export async function linkTargets(editor: EditorController): Promise<LinkTargets> {
  const t = obj(await query(editor, "link.targets"));
  return {
    headings: arr(t.headings).map((h) => {
      const o = obj(h);
      return { block: Number(o.block) || 0, level: Number(o.level) || 1, text: str(o.text) };
    }),
    bookmarks: arr(t.bookmarks).map((b) => str(b)).filter(Boolean),
  };
}

/** Runs a command for its answer only: its patch is not applied, so the UI requests it makes (open
 * a dialog) are dropped. For listing commands that are registered as mutating (`insert.icon` without
 * an id, `edit.pasteSpecial` without `as`). */
export async function runForValue(editor: EditorController, id: string, params?: unknown): Promise<unknown> {
  const { value } = await editor.client.run("cmd.run", { doc: editor.state.doc, id, params });
  return value;
}

/** The document's theme accent colours 1–6 (`#RRGGBB`), from `doc.props` when the host gives them. */
export const OFFICE_ACCENTS = ["#4472C4", "#ED7D31", "#A5A5A5", "#FFC000", "#5B9BD5", "#70AD47"];
export function useAccents(editor: EditorController): string[] {
  const [accents, setAccents] = useState(OFFICE_ACCENTS);
  useEffect(() => {
    let live = true;
    query(editor, "doc.props")
      .then((p) => {
        const theme = arr(obj(p).themeColors).map((c) => {
          const s = str(c);
          return s ? (s.startsWith("#") ? s : "#" + s) : "";
        });
        if (live && theme.length >= 10 && theme.every(Boolean)) setAccents(theme.slice(4, 10));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [editor]);
  return accents;
}
