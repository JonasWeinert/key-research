// Settings › This workspace › History: how long the workspace's changes are kept, the most space they
// may take, when old ones are combined, and the history's size now (history.settings.get/set,
// history.stats). Where this window does not offer those actions the page says what is kept.
import { useEffect, useState } from "react";
import "./history.css";
import { announce } from "../../../apps/key-office/apps/key/src/renderer/a11y";
import { Group, Row } from "../../../apps/key-office/apps/key/src/renderer/Settings";
import { DEFAULT_SETTINGS, bytesText, changes, optionalActions, plural, readSettings, readStats, saveSettings, type HistorySettings, type HistoryStats } from "./history-model";

const KEEP: [number | null, string][] = [
  [30, "30 days"],
  [90, "90 days"],
  [180, "6 months"],
  [365, "A year"],
  [730, "2 years"],
  [null, "Forever"],
];
const MB = 1024 * 1024;
const SPACE: [number | null, string][] = [
  [100 * MB, "100 MB"],
  [500 * MB, "500 MB"],
  [1024 * MB, "1 GB"],
  [5 * 1024 * MB, "5 GB"],
  [null, "No limit"],
];
const COMBINE: [number, string][] = [
  [7, "After a week"],
  [30, "After 30 days"],
  [90, "After 90 days"],
  [365, "After a year"],
];
const labelOf = <T,>(options: [T, string][], value: T, fallback: string) => options.find(([v]) => v === value)?.[1] ?? fallback;
const encode = (value: number | null) => (value === null ? "" : String(value));
const decode = (value: string) => (value === "" ? null : Number(value));
/** The choices, with the current value among them even when it is not one of the usual ones. */
function choices<T extends number | null>(options: [T, string][], value: T, custom: (v: T) => string): [T, string][] {
  return options.some(([v]) => v === value) ? options : [...options, [value, custom(value)]];
}
const day = (at: number) => new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });

export function HistorySettingsPage({ workspaceId, onShowHistory }: { workspaceId: string; onShowHistory?: () => void }) {
  const [offered, setOffered] = useState<{ settings: boolean; stats: boolean }>();
  const [settings, setSettings] = useState<HistorySettings>();
  const [stats, setStats] = useState<HistoryStats | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    let current = true;
    void (async () => {
      const found = await optionalActions(workspaceId);
      if (!current) return;
      setOffered(found);
      try {
        const [read, size] = await Promise.all([found.settings ? readSettings(workspaceId) : Promise.resolve(DEFAULT_SETTINGS), found.stats ? readStats(workspaceId) : Promise.resolve(null)]);
        if (!current) return;
        setSettings({ ...DEFAULT_SETTINGS, ...read });
        setStats(size);
      } catch (e) {
        if (current) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      current = false;
    };
  }, [workspaceId]);

  const save = async (patch: Partial<HistorySettings>) => {
    if (!settings || busy) return;
    const next = { ...settings, ...patch };
    setBusy(true);
    setError(undefined);
    setSettings(next);
    try {
      const saved = await saveSettings(workspaceId, next);
      setSettings({ ...DEFAULT_SETTINGS, ...saved });
      if (offered?.stats) setStats(await readStats(workspaceId));
      announce("History settings saved");
    } catch (e) {
      setSettings(settings);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const editable = !!offered?.settings && !!settings;
  const current = settings ?? DEFAULT_SETTINGS;
  const size = stats
    ? `${changes(stats.entries)} · ${bytesText(stats.bytes)}${stats.pinned ? ` · ${stats.pinned.toLocaleString()} pinned` : ""}${stats.oldest ? ` · since ${day(stats.oldest)}` : ""}`
    : undefined;
  return (
    <>
      <Group
        title="Keeping changes"
        footer={
          offered && !offered.settings
            ? "This version of Key keeps these as shown. Pinned changes and checkpoints are always kept."
            : "Pinned changes and checkpoints are always kept, however old."
        }
      >
        <Row label="Keep changes for" detail="Older changes are removed and can no longer be undone.">
          {editable ? (
            <select className="kx-settings-select" aria-label="Keep changes for" disabled={busy} value={encode(current.keepDays)} onChange={(e) => void save({ keepDays: decode(e.target.value) })}>
              {choices(KEEP, current.keepDays, (v) => plural(v ?? 0, "day")).map(([value, label]) => (
                <option key={encode(value)} value={encode(value)}>
                  {label}
                </option>
              ))}
            </select>
          ) : (
            <span className="kx-history-setting-value">{labelOf(KEEP, current.keepDays, plural(current.keepDays ?? 0, "day"))}</span>
          )}
        </Row>
        <Row label="Most space" detail="When the history is larger, its oldest changes go first.">
          {editable ? (
            <select className="kx-settings-select" aria-label="Most space for the history" disabled={busy} value={encode(current.maxBytes)} onChange={(e) => void save({ maxBytes: decode(e.target.value) })}>
              {choices(SPACE, current.maxBytes, (v) => bytesText(v ?? 0)).map(([value, label]) => (
                <option key={encode(value)} value={encode(value)}>
                  {label}
                </option>
              ))}
            </select>
          ) : (
            <span className="kx-history-setting-value">{labelOf(SPACE, current.maxBytes, bytesText(current.maxBytes ?? 0))}</span>
          )}
        </Row>
        <Row label="Combine small changes" detail="Your edits of one day, and the agent's, become one change each.">
          {editable ? (
            <select className="kx-settings-select" aria-label="Combine small changes" disabled={busy} value={String(current.compactAfterDays)} onChange={(e) => void save({ compactAfterDays: Number(e.target.value) })}>
              {choices(COMBINE, current.compactAfterDays, (v) => `After ${plural(v, "day")}`).map(([value, label]) => (
                <option key={value} value={String(value)}>
                  {label}
                </option>
              ))}
            </select>
          ) : (
            <span className="kx-history-setting-value">{labelOf(COMBINE, current.compactAfterDays, `After ${plural(current.compactAfterDays, "day")}`)}</span>
          )}
        </Row>
        {error && (
          <p className="kx-settings-footnote" role="alert">
            {error}
          </p>
        )}
      </Group>
      <Group title="This workspace">
        <Row label="History" detail={size}>
          {onShowHistory && (
            <button type="button" className="kx-settings-button" onClick={onShowHistory}>
              Show History
            </button>
          )}
        </Row>
      </Group>
    </>
  );
}
