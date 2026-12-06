// Key's motion set, drawn in the icon grid (docs/design/icon-options/full-set.html, "Motion"):
// Waiting (no known end), Progress (a known end) and ActionMark (once, after an action).
// Ink is currentColor, the caret takes the accent, the agent's spark is the one other colour.
import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Glyph, GLYPH_CARET, GLYPH_MAGIC, glyphStroke } from './Glyph';
import { glyphs, type GlyphName } from './glyphs';
import './motion.css';

const INK = 'currentColor';
const ACC = GLYPH_CARET;
/** The sub-paths of a path, one per `M`. */
const sub = (d?: string) => (d ?? '').split(/(?=M)/);
const PAGE = glyphs.doc.body ?? '';
const AGENT = glyphs.sparkle;

type Shared = {
  size?: number;
  className?: string;
  style?: CSSProperties;
  title?: string;
  role?: string;
  'data-testid'?: string;
  [data: `data-${string}`]: unknown;
};

/** The accessible side of an indicator: named → announced; unnamed → decoration beside a text label. */
type Named = { 'aria-label'?: string; label?: string };

function Frame({
  size = 16,
  kind,
  className,
  children,
  viewBox = '0 0 16 16',
  width,
  a11y,
  ...rest
}: Shared & { kind: string; children: ReactNode; viewBox?: string; width?: number | string; a11y: Record<string, unknown> }) {
  return (
    <svg
      className={className ? `${kind} ${className}` : kind}
      width={width ?? size}
      height={size}
      viewBox={viewBox}
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      focusable="false"
      {...a11y}
      {...rest}
    >
      {children}
    </svg>
  );
}

const statusA11y = (label?: string) => (label ? { role: 'status', 'aria-label': label, 'aria-busy': true } : { 'aria-hidden': true });
const clamp = (value: number) => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0);
function progressA11y(label: string | undefined, value: number | undefined) {
  if (!label) return { 'aria-hidden': true };
  return {
    role: 'progressbar',
    'aria-label': label,
    'aria-valuemin': 0,
    'aria-valuemax': 100,
    ...(value === undefined ? {} : { 'aria-valuenow': Math.round(clamp(value) * 100) }),
  };
}

type PathProps = { d: string; col?: string; sw: number; cls?: string; opacity?: number; delay?: number; unit?: boolean };
function P({ d, col = INK, sw, cls, opacity, delay, unit }: PathProps) {
  return (
    <path
      className={cls}
      d={d}
      stroke={col}
      strokeWidth={sw}
      opacity={opacity}
      pathLength={unit ? 1 : undefined}
      style={delay === undefined ? undefined : { animationDelay: `${delay}s` }}
    />
  );
}
/** Strokes that draw one after another, then fade together. */
function Seq({ list, col, sw, gap = 0.55 }: { list: string[]; col: string | string[]; sw: number; gap?: number }) {
  return (
    <>
      {list.map((d, i) => (
        <P key={d} d={d} col={Array.isArray(col) ? col[i] : col} sw={sw} cls="kx-m-fill" unit delay={Number((i * gap).toFixed(2))} />
      ))}
    </>
  );
}

function Spinner({ sw }: { sw: number }) {
  return (
    <>
      <circle cx="8" cy="8" r="5.75" stroke={INK} opacity={0.16} strokeWidth={sw} />
      <P d="M8 2.25A5.75 5.75 0 0 1 13.75 8" col={ACC} sw={sw} cls="kx-m-spin" />
    </>
  );
}
function AgentOrbit({ sw }: { sw: number }) {
  return (
    <>
      <g className="kx-m-orbit">
        <P d={AGENT.ink ?? ''} sw={sw} />
        <path className="kx-m-twinkle" d={AGENT.magic} fill={GLYPH_MAGIC} />
      </g>
      <P d={AGENT.caret ?? ''} col={ACC} sw={sw} />
    </>
  );
}
function SearchLoop({ sw }: { sw: number }) {
  // The lens hides the lines behind it without knowing the surface's colour.
  const mask = useId();
  return (
    <>
      <mask id={mask} maskUnits="userSpaceOnUse" x="0" y="0" width="16" height="16">
        <rect width="16" height="16" fill="#fff" />
        <circle className="kx-m-roam" cx="7" cy="7" r="3.5" fill="#000" />
      </mask>
      <g mask={`url(#${mask})`}>
        <P d="M2.5 4.5H13.5M2.5 8.5H13.5M2.5 12.5H9.5" sw={sw} opacity={0.18} />
      </g>
      <g className="kx-m-roam">
        <circle cx="7" cy="7" r="3.5" stroke={INK} strokeWidth={sw} />
        <P d="M9.6 9.6L12.25 12.25" col={ACC} sw={sw} />
      </g>
    </>
  );
}

const DETAIL_LINES = ['M5.5 4.5H13.5', 'M5.5 8H11.5', 'M5.5 11.5H9.5'];
const WAITING = {
  /** Looking up a source's details: the fields fill in. */
  details: (sw) => (
    <>
      {DETAIL_LINES.map((d) => (
        <P key={d} d={d} sw={sw} opacity={0.16} />
      ))}
      <Seq list={DETAIL_LINES} col={INK} sw={sw} />
      <P d="M2.75 3V6" col={ACC} sw={sw} cls="kx-m-hop" />
    </>
  ),
  /** Finding references: each is looked up in turn. */
  references: (sw) => (
    <>
      <P d="M5.5 3H3.25V13H5.5M10.5 3H12.75V13H10.5" sw={sw} />
      <P d="M8 5.5V10.5" col={ACC} sw={sw} cls="kx-m-tick" />
    </>
  ),
  /** A search is out. */
  search: (sw) => <SearchLoop sw={sw} />,
  /** Text is taken from a PDF or a scan. */
  reading: (sw) => (
    <>
      <P d={PAGE} sw={sw} />
      <P d="M6 7H10M6 9.5H10M6 12H8.5" sw={sw} opacity={0.25} />
      <P d="M5 0H11" col={ACC} sw={sw} cls="kx-m-scan" />
    </>
  ),
  /** Passages are linked by meaning. */
  indexing: (sw) => (
    <>
      <P d="M8 3.5h.01M3.5 12h.01M12.5 12h.01" sw={sw * 1.6} />
      <Seq list={['M7.1 5.3L4.4 10.3', 'M5.5 12H10.5', 'M11.6 10.3L8.9 5.3']} col={ACC} sw={sw} gap={0.5} />
    </>
  ),
  /** A library arrives, spine by spine. */
  importing: (sw) => <Seq list={['M3 2.5V13.5', 'M6.75 2.5V13.5', 'M10.25 4.25L13.25 13.5']} col={[ACC, INK, INK]} sw={sw} gap={0.5} />,
  /** Changes travel to and from a reference manager. */
  syncing: (sw) => (
    <>
      <g className="kx-m-cycle">
        <P d={glyphs.sync.ink ?? ''} sw={sw} />
      </g>
      <P d="M8 6.5V9.5" col={ACC} sw={sw} cls="kx-m-blink" />
    </>
  ),
  /** A review's records are kept or set aside, one by one. */
  screening: (sw) => (
    <>
      <P d="M7.5 4H13.5M7.5 8H13.5M7.5 12H11.5" sw={sw} opacity={0.3} />
      <Seq list={['M2.5 4L3.75 5.25L5.75 2.75', 'M2.75 8H5.5', 'M2.5 12L3.75 13.25L5.75 10.75']} col={[ACC, INK, ACC]} sw={sw} />
    </>
  ),
  /** The assistant is composing. */
  writing: (sw) => (
    <>
      {[3, 6.25, 9.5].map((x, i) => (
        <P key={x} d={`M${x} 11.5h.01`} sw={sw * 1.25} cls="kx-m-dot" delay={Number((i * 0.16).toFixed(2))} />
      ))}
      <P d="M12.75 3.5V12.5" col={ACC} sw={sw} cls="kx-m-blink" />
    </>
  ),
  /** The agent icon itself, its spark travelling the orbit. */
  agent: (sw) => <AgentOrbit sw={sw} />,
  /** The app or a workspace starts. */
  opening: (sw) => (
    <>
      <P d="M4.25 3V13" col={ACC} sw={sw} cls="kx-m-blink" />
      <P d="M11.75 3.5L7.25 8L11.75 12.5" sw={sw} cls="kx-m-draw" unit />
    </>
  ),
  /** Anything else. */
  spinner: (sw) => <Spinner sw={sw} />,
} satisfies Record<string, (sw: number) => ReactNode>;

export type WaitingKind = keyof typeof WAITING;
export const WAITING_KINDS = Object.keys(WAITING) as WaitingKind[];

/** A wait with no known end. Pass `label` when no text beside it says what is awaited. */
export function Waiting({ kind = 'spinner', size = 16, label, 'aria-label': ariaLabel, ...rest }: Shared & Named & { kind?: WaitingKind }) {
  return (
    <Frame size={size} kind={`kx-waiting kx-waiting-${kind}`} a11y={statusA11y(ariaLabel ?? label)} {...rest}>
      {WAITING[kind](glyphStroke(size))}
    </Frame>
  );
}

/** A ring that closes as `value` runs 0 to 1; a spinner while it is unknown, a check when done. */
export function ProgressRing({ value, size = 16, label, 'aria-label': ariaLabel, ...rest }: Shared & Named & { value?: number }) {
  const sw = glyphStroke(size);
  const name = ariaLabel ?? label;
  if (value === undefined) {
    return (
      <Frame size={size} kind="kx-progress-ring" a11y={progressA11y(name, undefined)} {...rest}>
        <Spinner sw={sw} />
      </Frame>
    );
  }
  const p = clamp(value);
  return (
    <Frame size={size} kind="kx-progress-ring" a11y={progressA11y(name, p)} {...rest}>
      <circle cx="8" cy="8" r="5.75" stroke={INK} opacity={0.14} strokeWidth={sw} />
      <circle className="kx-m-value" cx="8" cy="8" r="5.75" pathLength={1} strokeDasharray={`${p} 1`} transform="rotate(-90 8 8)" stroke={ACC} strokeWidth={sw} />
      {p >= 1 ? <P d="M5.4 8.2L7.2 10L10.6 6.2" col={ACC} sw={sw} /> : <P d="M8 5.5V10.5" col={ACC} sw={sw} cls="kx-m-blink" />}
    </Frame>
  );
}

/** The bar with the caret at its head. Fills its container's width; `value` (0 to 1) unknown → the caret travels. */
export function ProgressBar({
  value,
  slim,
  label,
  'aria-label': ariaLabel,
  className,
  ...rest
}: Omit<Shared, 'size'> & Named & { value?: number; /** Take a thin meter's 4px of room; the caret reaches past it. */ slim?: boolean }) {
  const p = value === undefined ? undefined : clamp(value);
  const x = (3 + 194 * (p ?? 0)).toFixed(1);
  return (
    <span className={className ? `kx-progress-bar ${className}` : 'kx-progress-bar'} data-slim={slim || undefined} {...progressA11y(ariaLabel ?? label, p)} {...rest}>
      <svg viewBox="0 0 200 16" preserveAspectRatio="none" fill="none" strokeLinecap="round" aria-hidden="true" focusable="false">
        <path d="M3 8H197" stroke={INK} strokeWidth={3} opacity={0.14} vectorEffect="non-scaling-stroke" />
        {p !== undefined && p > 0 && <path d={`M3 8H${x}`} stroke={ACC} strokeWidth={3} vectorEffect="non-scaling-stroke" />}
        {p === undefined ? (
          <path className="kx-m-travel" d="M3 2.5V13.5" stroke={ACC} strokeWidth={2} vectorEffect="non-scaling-stroke" />
        ) : (
          p < 1 && <path className="kx-m-blink" d={`M${x} 2.5V13.5`} stroke={ACC} strokeWidth={2} vectorEffect="non-scaling-stroke" />
        )}
      </svg>
    </span>
  );
}

/** A page that fills from the bottom: a file arriving. */
export function ProgressPage({ value, size = 16, label, 'aria-label': ariaLabel, ...rest }: Shared & Named & { value: number }) {
  const clip = useId();
  const p = clamp(value);
  const sw = glyphStroke(size);
  return (
    <Frame size={size} kind="kx-progress-page" a11y={progressA11y(ariaLabel ?? label, p)} {...rest}>
      <clipPath id={clip}>
        <rect x="0" y={(14.25 - 12.5 * p).toFixed(2)} width="16" height="16" />
      </clipPath>
      <path d={PAGE} fill={ACC} opacity={p >= 1 ? 1 : 0.45} clipPath={`url(#${clip})`} />
      <P d={PAGE} col={p >= 1 ? ACC : INK} sw={sw} />
    </Frame>
  );
}

/** How many of `total` whole units a 0-to-1 value has passed. */
const unitsDone = (value: number, total: number) => Math.min(total, Math.floor(clamp(value) * total + 1e-6));

/** Book spines arriving on a shelf: an import. */
export function ProgressSpines({
  value,
  count = 30,
  label,
  'aria-label': ariaLabel,
  className,
  ...rest
}: Omit<Shared, 'size'> & Named & { value: number; count?: number }) {
  const p = clamp(value);
  const at = Math.floor(p * count + 1e-6);
  const step = 194 / Math.max(1, count - 1);
  return (
    <span className={className ? `kx-progress-bar ${className}` : 'kx-progress-bar'} {...progressA11y(ariaLabel ?? label, p)} {...rest}>
      <svg viewBox="0 0 200 16" preserveAspectRatio="none" fill="none" strokeLinecap="round" strokeWidth={2} aria-hidden="true" focusable="false">
        {Array.from({ length: count }, (_, i) => {
          const x = Number((3 + i * step).toFixed(2));
          const d = i % 7 === 5 ? `M${x - 1} 4L${x + 1.25} 13.5` : `M${x} 2.5V13.5`;
          if (i < at) return <path key={i} d={d} stroke={i % 7 ? INK : ACC} vectorEffect="non-scaling-stroke" />;
          if (i === at && p < 1) return <path key={i} className="kx-m-blink" d={`M${x} 2.5V13.5`} stroke={ACC} vectorEffect="non-scaling-stroke" />;
          return <path key={i} d={d} stroke={INK} opacity={0.13} vectorEffect="non-scaling-stroke" />;
        })}
      </svg>
    </span>
  );
}

/** A field of dots that light up: indexing. */
export function ProgressDots({
  value,
  columns = 32,
  label,
  'aria-label': ariaLabel,
  className,
  ...rest
}: Omit<Shared, 'size'> & Named & { value: number; columns?: number }) {
  const rows = 3;
  const p = clamp(value);
  const on = Math.floor(p * columns * rows + 1e-6);
  const step = 192 / Math.max(1, columns - 1);
  return (
    <span className={className ? `kx-progress-bar ${className}` : 'kx-progress-bar'} {...progressA11y(ariaLabel ?? label, p)} {...rest}>
      <svg viewBox="0 0 200 16" preserveAspectRatio="none" fill="none" strokeLinecap="round" strokeWidth={2.3} aria-hidden="true" focusable="false">
        {Array.from({ length: columns * rows }, (_, k) => {
          const c = Math.floor(k / rows);
          const r = k % rows;
          // A dot is a zero-length stroke, so it stays round however wide the field is drawn.
          return <path key={k} d={`M${(4 + c * step).toFixed(1)} ${3 + r * 5}h.01`} stroke={k < on ? ACC : INK} opacity={k < on ? undefined : 0.15} vectorEffect="non-scaling-stroke" />;
        })}
      </svg>
    </span>
  );
}

/** The agent's plan: done steps are lines, the caret waits at the current one. */
export function ProgressSteps({ total, done, size = 16, label, 'aria-label': ariaLabel, ...rest }: Shared & Named & { total: number; done: number }) {
  const n = Math.max(1, Math.round(total));
  const at = Math.min(n, Math.max(0, Math.round(done)));
  return (
    <Frame size={size} width={(size * (n * 16 + 4)) / 16} viewBox={`0 0 ${n * 16 + 4} 16`} kind="kx-progress-steps" a11y={progressA11y(ariaLabel ?? label, at / n)} {...rest}>
      {Array.from({ length: n }, (_, i) => {
        const x = 3 + i * 16;
        if (i < at) return <path key={i} d={`M${x} 8H${x + 9}`} stroke={ACC} strokeWidth={2.5} />;
        if (i === at) return <path key={i} className="kx-m-blink" d={`M${x + 4.5} 3V13`} stroke={ACC} strokeWidth={2} />;
        return <path key={i} d={`M${x} 8H${x + 9}`} stroke={INK} strokeWidth={2.5} opacity={0.16} />;
      })}
    </Frame>
  );
}

export type ProgressStage = { icon: GlyphName; label: string };
/** Named stages in a row (Find PDF): done ones are filled, the current one pulses. `at` counts the done stages. */
export function ProgressStages({ stages, at, size = 20, className, ...rest }: Omit<Shared, 'size'> & { stages: ProgressStage[]; at: number; size?: number }) {
  const now = Math.min(stages.length, Math.max(0, Math.round(at)));
  const text = now >= stages.length ? 'Done' : stages[now].label;
  return (
    <span
      className={className ? `kx-progress-stages ${className}` : 'kx-progress-stages'}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={stages.length}
      aria-valuenow={now}
      aria-valuetext={text}
      {...rest}
    >
      {stages.map((stage, i) => (
        <span key={stage.icon + i} className="kx-progress-stage-slot">
          {i > 0 && <i data-done={i <= now || undefined} />}
          <span className="kx-progress-stage" data-state={i < now ? 'done' : i === now ? 'now' : 'todo'} title={stage.label}>
            <Glyph name={stage.icon} size={size} filled={i < now} style={i === now ? undefined : NO_CARET} />
          </span>
        </span>
      ))}
    </span>
  );
}
const NO_CARET = { '--kx-glyph-caret': 'currentColor' } as CSSProperties;

/** Fields checked one after another (Update details): a check, the caret, or a dash to come. */
export function ProgressChips({ fields, at, className, ...rest }: Omit<Shared, 'size'> & { fields: string[]; at: number }) {
  const now = Math.min(fields.length, Math.max(0, Math.round(at)));
  return (
    <span
      className={className ? `kx-progress-chips ${className}` : 'kx-progress-chips'}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={fields.length}
      aria-valuenow={now}
      {...rest}
    >
      {fields.map((field, i) => (
        <span key={field} data-state={i < now ? 'done' : i === now ? 'now' : 'todo'}>
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
            {i < now ? (
              <path d="M3.5 8.5L6.5 11.5L12.5 4.5" stroke={ACC} strokeWidth={2} />
            ) : i === now ? (
              <path className="kx-m-blink" d="M8 2.5V13.5" stroke={ACC} strokeWidth={2} />
            ) : (
              <path d="M5 8H11" stroke={INK} strokeWidth={2} opacity={0.3} />
            )}
          </svg>
          {field}
        </span>
      ))}
    </span>
  );
}

function Drop({ icon, sw, from }: { icon: 'inbox' | 'folder'; sw: number; from: string }) {
  return (
    <>
      <path className="kx-b-flash" d={glyphs[icon].body} fill={ACC} />
      <g className="kx-b-land">
        <P d={glyphs[icon].ink ?? ''} sw={sw} />
      </g>
      <P d={from} col={ACC} sw={sw} cls="kx-b-drop" />
    </>
  );
}

const ACTIONS = {
  /** Saved from the browser: it lands in the inbox. */
  saved: (sw) => <Drop icon="inbox" sw={sw} from="M8 0.5V4.5" />,
  /** Citation inserted: the brackets close around the caret. */
  cited: (sw) => (
    <>
      <P d="M5.5 3H3.25V13H5.5" sw={sw} cls="kx-b-inl" />
      <P d="M10.5 3H12.75V13H10.5" sw={sw} cls="kx-b-inr" />
      <P d="M8 5.5V10.5" col={ACC} sw={sw} cls="kx-b-grow" />
    </>
  ),
  /** Highlighted: the pen moves and leaves its line. */
  highlighted: (sw) => (
    <>
      <g className="kx-b-slide">
        <P d={glyphs.highlight.ink ?? ''} sw={sw} />
      </g>
      <P d="M2.75 14.25H13.25" col={ACC} sw={sw} cls="kx-b-draw" unit />
    </>
  ),
  /** Copied: the copy lifts off; a check takes the caret's place. */
  copied: (sw) => {
    const [front, back] = sub(glyphs.copy.ink);
    return (
      <>
        <P d={back ?? ''} sw={sw} />
        <g className="kx-b-lift">
          <P d={front ?? ''} sw={sw} />
        </g>
        <P d="M7.4 9.6L8.9 11.1L11.6 8" col={ACC} sw={sw} cls="kx-b-draw" unit delay={0.3} />
      </>
    );
  },
  /** Starred: the star pops and stays filled. */
  starred: (sw) => (
    <g className="kx-b-pop">
      <P d={glyphs.star.ink ?? ''} sw={sw} />
      <path className="kx-b-fillin" d={glyphs.star.body} fill={ACC} stroke={ACC} strokeWidth={sw} />
    </g>
  ),
  /** Added to a collection: the source drops into the folder. */
  collected: (sw) => <Drop icon="folder" sw={sw} from="M8 1V5" />,
  /** PDF found: the lock opens. */
  pdfFound: (sw) => {
    const [body, shackle] = sub(glyphs.lock.ink);
    return (
      <>
        <path className="kx-b-fillin" d={glyphs.lock.body} fill={ACC} opacity={0.22} />
        <P d={body ?? ''} sw={sw} />
        <P d={shackle ?? ''} sw={sw} cls="kx-b-shackle" />
        <P d={glyphs.lock.caret ?? ''} col={ACC} sw={sw} />
      </>
    );
  },
  /** Synced: one turn of the arrows, then a check. */
  synced: (sw) => (
    <>
      <g className="kx-b-turn">
        <P d={glyphs.sync.ink ?? ''} sw={sw} />
      </g>
      <P d="M6.4 8.1L7.6 9.3L9.7 6.9" col={ACC} sw={sw} cls="kx-b-draw" unit delay={0.7} />
    </>
  ),
  /** Deleted: the lid tips up and settles. */
  deleted: (sw) => {
    const [bar, handle, can] = sub(glyphs.trash.ink);
    return (
      <>
        <g className="kx-b-lid">
          <P d={(bar ?? '') + (handle ?? '')} sw={sw} />
        </g>
        <P d={can ?? ''} sw={sw} />
        <P d={glyphs.trash.caret ?? ''} col={ACC} sw={sw} />
      </>
    );
  },
  /** Agent finished: a last lap, and the spark flares. */
  agentDone: (sw) => (
    <>
      <g className="kx-b-turn kx-b-turn-agent">
        <P d={AGENT.ink ?? ''} sw={sw} />
        <path className="kx-b-flare" d={AGENT.magic} fill={GLYPH_MAGIC} />
      </g>
      <P d={AGENT.caret ?? ''} col={ACC} sw={sw} />
    </>
  ),
} satisfies Record<string, (sw: number) => ReactNode>;

export type ActionKind = keyof typeof ACTIONS;
export const ACTION_KINDS = Object.keys(ACTIONS) as ActionKind[];

/** A drawing that plays once when it appears, and rests on its last frame. It is decoration: the
 * control it sits in keeps its own name, and the outcome is said in text or by the control's state. */
export function ActionMark({ kind, size = 16, ...rest }: Shared & { kind: ActionKind }) {
  return (
    <Frame size={size} kind={`kx-action-mark kx-action-${kind}`} a11y={{ 'aria-hidden': true }} {...rest}>
      {ACTIONS[kind](glyphStroke(size))}
    </Frame>
  );
}

/** True for `ms` after `on` turns true while mounted (not when it was already true on mount):
 * the moment to draw `<ActionMark>` in place of the icon whose state just changed. `scope` names
 * the thing the state belongs to, so showing another thing whose state is already on plays nothing. */
export function useActionOn(on: boolean, ms = 1400, scope?: string | number): boolean {
  const [playing, play] = useActionMark(ms);
  const was = useRef({ on, scope });
  const played = useRef<string | number>(undefined);
  useEffect(() => {
    if (on && !was.current.on && was.current.scope === scope) {
      played.current = scope;
      play();
    }
    was.current = { on, scope };
  }, [on, scope, play]);
  return playing && on && played.current === scope;
}

/** For an icon button: `play()` after the action succeeds, and draw `<ActionMark>` in place of the
 * icon while `playing` is true. It goes back to the icon after `ms`. */
export function useActionMark(ms = 1400): [playing: boolean, play: () => void] {
  const [playing, setPlaying] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const play = useCallback(() => {
    clearTimeout(timer.current);
    setPlaying(true);
    timer.current = setTimeout(() => setPlaying(false), ms);
  }, [ms]);
  return [playing, play];
}
