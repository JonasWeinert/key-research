// The few Key glyphs the citation UI uses (paths from Key's glyph set, 16-unit grid).
import type { SVGProps } from "react";

const G = {
  search: { s: "M2.5 7A4.5 4.5 0 1 0 11.5 7A4.5 4.5 0 1 0 2.5 7ZM10.3 10.3 13.5 13.5" },
  warning: {
    s: "M8.69 3.47L13.51 12.03Q14.2 13.25 12.8 13.25L3.2 13.25Q1.8 13.25 2.49 12.03L7.31 3.47Q8 2.25 8.69 3.47ZM8 6.4V9.4",
    f: "M7.15 11.3A0.85 0.85 0 1 0 8.85 11.3A0.85 0.85 0 1 0 7.15 11.3Z",
  },
  check: { s: "M3.25 8.4 6.4 11.5 12.75 4.6" },
  close: { s: "M4.25 4.25 11.75 11.75M11.75 4.25 4.25 11.75" },
  external: { s: "M7 3.25H4.75C3.92 3.25 3.25 3.92 3.25 4.75V11.25C3.25 12.08 3.92 12.75 4.75 12.75H11.25C12.08 12.75 12.75 12.08 12.75 11.25V9M9.5 2.75H13.25V6.5M13.25 2.75 7.75 8.25" },
  chevronDown: { s: "M3.5 6 8 10.5 12.5 6" },
  chevronRight: { s: "M6 3.5 10.5 8 6 12.5" },
  chevronUp: { s: "M3.5 10 8 5.5 12.5 10" },
  plus: { s: "M8 3.25V12.75M3.25 8H12.75" },
  more: { f: "M2.6 8A1.1 1.1 0 1 0 4.8 8A1.1 1.1 0 1 0 2.6 8ZM6.9 8A1.1 1.1 0 1 0 9.1 8A1.1 1.1 0 1 0 6.9 8ZM11.2 8A1.1 1.1 0 1 0 13.4 8A1.1 1.1 0 1 0 11.2 8Z" },
  pane: { s: "M3.25 2.75H12.75C13.3 2.75 13.75 3.2 13.75 3.75V12.25C13.75 12.8 13.3 13.25 12.75 13.25H3.25C2.7 13.25 2.25 12.8 2.25 12.25V3.75C2.25 3.2 2.7 2.75 3.25 2.75ZM10 2.75V13.25" },
  doc: { s: "M4.75 1.75H9.5L12.75 5V12.75C12.75 13.58 12.08 14.25 11.25 14.25H4.75C3.92 14.25 3.25 13.58 3.25 12.75V3.25C3.25 2.42 3.92 1.75 4.75 1.75ZM9.25 1.75V4.25C9.25 4.8 9.7 5.25 10.25 5.25H12.75M5.75 8.25H10.25M5.75 10.75H8.75" },
  info: { s: "M2.25 8A5.75 5.75 0 1 0 13.75 8A5.75 5.75 0 1 0 2.25 8ZM8 7.25V11.25", f: "M7.1 5A0.9 0.9 0 1 0 8.9 5A0.9 0.9 0 1 0 7.1 5Z" },
  quote: {
    f: "M3 10.25A2.05 2.05 0 1 0 7.1 10.25A2.05 2.05 0 1 0 3 10.25ZM8.9 10.25A2.05 2.05 0 1 0 13 10.25A2.05 2.05 0 1 0 8.9 10.25Z",
    s: "M3.05 10.25C3.05 7.5 4.3 5.4 6.6 4.4M8.95 10.25C8.95 7.5 10.2 5.4 12.5 4.4",
  },
  sync: { s: "M12.8 6.5A5 5 0 0 0 3.6 5.3M3.2 9.5A5 5 0 0 0 12.4 10.7M3.25 2.6V5.4H6M12.75 13.4V10.6H10" },
  list: {
    s: "M5.75 4H13.25M5.75 8H13.25M5.75 12H13.25",
    f: "M2 4A0.9 0.9 0 1 0 3.8 4A0.9 0.9 0 1 0 2 4ZM2 8A0.9 0.9 0 1 0 3.8 8A0.9 0.9 0 1 0 2 8ZM2 12A0.9 0.9 0 1 0 3.8 12A0.9 0.9 0 1 0 2 12Z",
  },
  book: { s: "M8 4.25C6.4 3.15 4.4 2.75 2.25 3V12.75C4.4 12.5 6.4 12.9 8 14 9.6 12.9 11.6 12.5 13.75 12.75V3C11.6 2.75 9.6 3.15 8 4.25ZM8 4.25V14" },
} satisfies Record<string, { s?: string; f?: string }>;

export type IconName = keyof typeof G;

const stroke = (size: number) => Math.min(2, Math.max(1.05, 1.4 * Math.sqrt(16 / size)));

export function Icon({ name, size = 16, ...rest }: SVGProps<SVGSVGElement> & { name: IconName; size?: number }) {
  const g: { s?: string; f?: string } = G[name];
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={stroke(size)} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...rest}>
      {g.f && <path d={g.f} fill="currentColor" fillRule="evenodd" stroke="none" />}
      {g.s && <path d={g.s} />}
    </svg>
  );
}
