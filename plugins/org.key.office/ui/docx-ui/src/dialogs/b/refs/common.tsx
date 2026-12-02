// Shared bits of the References and Review dialogs: caption labels, number formats, leaders, the
// sample card of the table dialogs, Word field-code switches and a modeless sheet.
import "./refs.css";
import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import type { EditorController } from "../../../state/editor";
import { Btn, query, type Option } from "../kit";

export const BUILT_IN_LABELS = ["Equation", "Figure", "Table"];

export const NUMBER_FORMATS: Option<string>[] = [
  { value: "ARABIC", label: "1, 2, 3, …" },
  { value: "alphabetic", label: "a, b, c, …" },
  { value: "ALPHABETIC", label: "A, B, C, …" },
  { value: "roman", label: "i, ii, iii, …" },
  { value: "ROMAN", label: "I, II, III, …" },
];

export const SEPARATORS: Option<string>[] = [
  { value: "-", label: "- (hyphen)" },
  { value: ".", label: ". (period)" },
  { value: ":", label: ": (colon)" },
  { value: "—", label: "— (em dash)" },
  { value: "–", label: "– (en dash)" },
];

export const LEADERS: Option<string>[] = [
  { value: "none", label: "(none)" },
  { value: "dot", label: "........" },
  { value: "hyphen", label: "--------" },
  { value: "underscore", label: "________" },
];

export const HEADING_LEVELS: Option<number>[] = Array.from({ length: 9 }, (_, i) => ({ value: i + 1, label: `Heading ${i + 1}` }));

// ── the person's caption labels (Word keeps them in Normal.dotm; Key keeps them per user) ──

const LABELS_KEY = "key-docx.captionLabels";
const LAST_LABEL_KEY = "key-docx.lastCaptionLabel";

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}
function save(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private window: the labels last this run */
  }
}

export const userLabels = (): string[] => load<string[]>(LABELS_KEY, []).filter((l) => typeof l === "string");
export const setUserLabels = (labels: string[]) => save(LABELS_KEY, labels.filter((l) => !BUILT_IN_LABELS.includes(l)));
export const lastLabel = (): string => load<string>(LAST_LABEL_KEY, "Figure");
export const setLastLabel = (label: string) => save(LAST_LABEL_KEY, label);

/** The built-in labels and the person's own: the ones the Caption dialog offers. */
export function ownLabels(): string[] {
  const out = [...BUILT_IN_LABELS];
  for (const l of userLabels()) if (!out.includes(l)) out.push(l);
  return out;
}

/** The labels to offer for lists of captions: built-in, the person's own and the document's (host query `references.captionLabels`). */
export async function captionLabels(editor: EditorController): Promise<string[]> {
  const out = ownLabels();
  try {
    const inDoc = await query<string[]>(editor, "references.captionLabels");
    for (const l of Array.isArray(inDoc) ? inDoc : []) if (typeof l === "string" && !out.includes(l)) out.push(l);
  } catch {
    /* host without the query: own labels only */
  }
  return out;
}

/** A label the person typed: no quotes, backslashes or control characters, ≤ 40 characters. */
export function cleanLabel(name: string): string | null {
  // eslint-disable-next-line no-control-regex
  const clean = [...name.replace(/["\\\u0000-\u001f\u007f]/g, "")].slice(0, 40).join("").trim();
  return clean || null;
}

// ── field codes ───────────────────────────────────────────────────────────

/** A parsed Word field code (`TOC \o "1-3" \h \z \u`). */
export interface FieldCode {
  name: string;
  switches: Map<string, string | true>;
}

export function parseField(instr: string): FieldCode {
  const tokens: string[] = [];
  const re = /"((?:[^"\\]|\\.)*)"|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(instr))) tokens.push(m[1] != null ? `"${m[1]}` : m[2]);
  const name = (tokens.shift() ?? "").toUpperCase();
  const switches = new Map<string, string | true>();
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.startsWith("\\") && t.length >= 2) {
      const key = t.slice(1, 2).toLowerCase();
      const next = tokens[i + 1];
      if (next != null && !next.startsWith("\\")) {
        switches.set(key, next.startsWith('"') ? next.slice(1) : next);
        i++;
      } else switches.set(key, true);
    }
  }
  return { name, switches };
}
export const has = (f: FieldCode, k: string) => f.switches.has(k);
export const arg = (f: FieldCode, k: string): string | undefined => {
  const v = f.switches.get(k);
  return typeof v === "string" ? v : undefined;
};

/** The first field named `name` in the body (host query `references.field`: `{instr, leader?}` or null). */
export async function bodyField(editor: EditorController, name: string): Promise<{ field: FieldCode; leader?: string } | null> {
  try {
    const r = await query<{ instr?: string; leader?: string } | null>(editor, "references.field", { name });
    if (!r || typeof r.instr !== "string") return null;
    return { field: parseField(r.instr), leader: r.leader };
  } catch {
    return null;
  }
}

// ── the sample card ─────────────────────────────────────────────────────

export interface SampleLine {
  level: number;
  text: string;
  page: string;
}

/** Lines on a sheet of paper (document look: white page, black ink in both themes). */
export function SampleCard({ lines, right, leader }: { lines: SampleLine[]; right: boolean; leader: string }) {
  return (
    <div className="kdxb-refs-card" aria-label="Preview">
      <div className="kdxb-refs-paper">
        {lines.map((l, i) => (
          <div key={i} className="kdxb-refs-line" style={{ paddingLeft: l.level * 14 }}>
            <span>{l.text}</span>
            {l.page && right && <i data-leader={leader} />}
            {l.page && <b data-right={right || undefined}>{l.page}</b>}
          </div>
        ))}
      </div>
    </div>
  );
}

// ── a modeless sheet: floats beside the document so the person can keep editing ──

export function Floating({ title, children, onClose, footer, error }: { title: ReactNode; children: ReactNode; onClose: () => void; footer: ReactNode; error?: string | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useEffect(() => {
    const el = ref.current;
    (el?.querySelector<HTMLElement>("input, select, [tabindex='0']") ?? el)?.focus();
  }, []);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  };
  return (
    <div ref={ref} className="kdxb-sheet kdxb-refs-floating" role="dialog" aria-labelledby={titleId} tabIndex={-1} onKeyDown={onKey}>
      <header>
        <h2 id={titleId}>{title}</h2>
        <button className="kdxb-close" aria-label="Close" onClick={onClose}>
          <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true"><path d="M1 1l6 6M7 1L1 7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>
        </button>
      </header>
      <div className="kdxb-body">
        {children}
        {error && <div className="kdxb-error" role="alert">{error}</div>}
      </div>
      <footer>
        <span className="kdxb-spacer" />
        <Btn onClick={onClose}>Close</Btn>
        {footer}
      </footer>
    </div>
  );
}

/** Reads `localStorage`-free per-dialog helper: whether the caret is in a table (Caption picks "Table"). */
export async function inTable(editor: EditorController): Promise<boolean> {
  if (editor.state.selection.handles?.some((h) => h.kind === "picture" || h.kind === "shape" || h.kind === "chart" || h.kind === "textBox")) return false;
  const extra = editor.state.format.extra;
  if (extra && typeof extra.inTable === "boolean") return extra.inTable;
  try {
    await editor.refreshStates(["table.deleteTable"]);
    return editor.state.commands["table.deleteTable"]?.enabled === true;
  } catch {
    return false;
  }
}
