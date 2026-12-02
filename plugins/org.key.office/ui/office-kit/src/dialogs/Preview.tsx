// The preview box of Font, Paragraph, Style, Bullets, Page Setup…: a piece of paper. What it shows
// is document content, drawn in the document's colours in every theme.
import type { CSSProperties, ReactNode } from "react";

export function Preview({ children, height = 88, paper, label = "Preview", style, center = true }: { children: ReactNode; height?: number; /** The document's page colour. */ paper?: string; label?: string; style?: CSSProperties; center?: boolean }) {
  return (
    <div className="kdx-preview" role="img" aria-label={label} data-center={center || undefined} style={{ height, ...(paper ? { ["--kdx-paper" as string]: paper } : null), ...style }}>
      {children}
    </div>
  );
}

/** Grey placeholder lines around a sample paragraph (Paragraph and Style previews). */
export function GreyText({ lines = 3, width = "100%" }: { lines?: number; width?: string }) {
  return (
    <div className="kdx-grey" style={{ width }}>
      {Array.from({ length: lines }, (_, i) => (
        <span key={i} style={{ width: i === lines - 1 ? "62%" : "100%" }} />
      ))}
    </div>
  );
}

/** A page outline drawn to scale (Page Setup, Columns, Margins). */
export function PageThumb({ w, h, margins, columns = 1, gap = 0, landscape, maxW = 120, maxH = 150, gutter = 0, children }: { w: number; h: number; margins?: { top: number; bottom: number; left: number; right: number }; columns?: number; gap?: number; landscape?: boolean; maxW?: number; maxH?: number; gutter?: number; children?: ReactNode }) {
  const [pw, ph] = landscape ? [Math.max(w, h), Math.min(w, h)] : [w, h];
  const s = Math.min(maxW / pw, maxH / ph);
  const m = margins ?? { top: 72, bottom: 72, left: 72, right: 72 };
  const textW = Math.max(1, pw - m.left - m.right - gutter);
  const colW = columns > 1 ? (textW - gap * (columns - 1)) / columns : textW;
  return (
    <div className="kdx-sheetpage" style={{ width: pw * s, height: ph * s }}>
      {Array.from({ length: Math.max(1, columns) }, (_, i) => (
        <div
          key={i}
          className="kdx-page-text"
          style={{ left: (m.left + gutter + i * (colW + gap)) * s, top: m.top * s, width: Math.max(1, colW * s), height: Math.max(1, (ph - m.top - m.bottom) * s) }}
        />
      ))}
      {children}
    </div>
  );
}
