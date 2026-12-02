/** A compact, accessible count and bar shared by rollups and sub-item summaries. */
export function DatabaseProgress({ done, total, label }: { done: number; total: number; label: string }) {
  const percentage = total > 0 ? Math.max(0, Math.min(100, done / total * 100)) : 0;
  return <span className="key-db-progress" aria-label={label}>
    <span className="key-db-progress-track" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percentage)}>
      <span className="key-db-progress-fill" style={{ width: `${percentage}%` }} />
    </span>
    <span className="key-db-progress-count">{done} / {total}</span>
  </span>;
}

export function databaseProgress(value: unknown): { done: number; total: number } | undefined {
  if (!value || typeof value !== "object" || !("done" in value) || !("total" in value)) return undefined;
  const { done, total } = value;
  return typeof done === "number" && typeof total === "number" && Number.isFinite(done) && Number.isFinite(total) && done >= 0 && total >= 0 && done <= total ? { done, total } : undefined;
}
