// A small progress ring: the status bar's busy items, library rows and the indexing panel.
/** A small determinate ring; spins softly while the fraction is unknown. */
export function ProgressRing({ fraction, size = 16 }: { fraction?: number; size?: number }) {
  const r = (size - 3) / 2;
  const c = 2 * Math.PI * r;
  const known = fraction !== undefined;
  return (
    <svg className="kx-ring" data-indeterminate={!known} width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <circle cx={size / 2} cy={size / 2} r={r} className="kx-ring-track" />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        className="kx-ring-value"
        strokeDasharray={c}
        strokeDashoffset={known ? c * (1 - Math.max(0.04, fraction)) : c * 0.7}
      />
    </svg>
  );
}
