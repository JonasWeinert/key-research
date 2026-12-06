import { useId, type SVGProps } from 'react';
import { glyphs, type Glyph as GlyphData, type GlyphName } from './glyphs';

export type GlyphProps = SVGProps<SVGSVGElement> & {
  name: GlyphName;
  size?: number;
  /** The filled variant, for selected or active states (line-only icons get heavier instead). */
  filled?: boolean;
};

/** Stroke in grid units: 1.5 at 16px, a little heavier when small and lighter when large so
 * the drawn weight stays close to 13px system text. */
export const glyphStroke = (size: number) => 1.5 * Math.min(1.22, Math.max(0.8, Math.sqrt(16 / size)));

/** The caret stroke's colour: the accent, unless the surroundings say otherwise (`--kx-glyph-caret`
 * is set to `currentColor` on accent-filled, selected, disabled and destructive controls). */
export const GLYPH_CARET = 'var(--kx-glyph-caret, var(--kx-accent, currentColor))';
/** The agent's spark, the set's one off-palette colour. */
export const GLYPH_MAGIC = 'var(--kx-magic, currentColor)';

export function Glyph({ name, size = 16, filled, strokeWidth, ...rest }: GlyphProps) {
  const g: GlyphData = glyphs[name];
  const mask = useId();
  const sw = Number(strokeWidth ?? glyphStroke(size));
  const solid = g.fill ? <path d={g.fill} fill="currentColor" fillRule="evenodd" stroke="none" /> : null;
  const magic = g.magic ? <path d={g.magic} fill={GLYPH_MAGIC} stroke="none" /> : null;
  let body;
  if (!filled) {
    body = (
      <>
        {g.ink && <path d={g.ink} />}
        {g.caret && <path d={g.caret} stroke={GLYPH_CARET} />}
      </>
    );
  } else if (!g.body) {
    body = <path d={(g.ink ?? '') + (g.caret ?? '')} strokeWidth={sw + 0.45} />;
  } else {
    const cut = (g.knock ?? '') + (g.caretIn ? (g.caret ?? '') : '');
    body = (
      <>
        <mask id={mask} maskUnits="userSpaceOnUse" x="0" y="0" width="16" height="16">
          <rect width="16" height="16" fill="#fff" stroke="none" />
          {cut && <path d={cut} stroke="#000" strokeWidth={sw * 0.95} />}
          {g.halo && g.caret && <path d={g.caret} stroke="#000" strokeWidth={sw + 2} />}
          {g.magicCut && <path d={g.magicCut} fill="#000" stroke="none" />}
        </mask>
        <g mask={`url(#${mask})`}>
          <path d={g.body} fill="currentColor" />
          {g.ink && <path d={g.ink} />}
        </g>
        {!g.caretIn && g.caret && <path d={g.caret} />}
      </>
    );
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={sw}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {body}
      {solid}
      {magic}
    </svg>
  );
}
