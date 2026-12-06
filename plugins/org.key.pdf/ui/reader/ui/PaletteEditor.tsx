// The highlight palette editor (roadmap R4): every colour of the workspace's palette with its
// name, meaning and shortcut, in order; add any colour, remove one (its highlights keep their
// colour), move one up or down. Shown in Settings › Reading and from the readers' swatch menu.
import { useState, type CSSProperties } from 'react';
import type { PaletteEntry } from '../../../../../apps/key-office/apps/key/src/renderer/annotations/annotation';
import { changePalette, colorRgb, usePalette } from '../../../../../apps/key-office/apps/key/src/renderer/annotations/palette';
import { Glyph } from './Glyph';
import './palette-editor.css';

/** `r g b` as the `#rrggbb` a colour field takes. */
export function rgbHex(rgb: string): string {
  return `#${rgb
    .split(/\s+/)
    .map(n => Math.max(0, Math.min(255, Number(n) || 0)).toString(16).padStart(2, '0'))
    .join('')}`;
}

/** A key press as a palette shortcut: one key, with ⌥ (⌘ and ⌃ stay the app's). */
export function shortcutFromKey(event: Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey'>): string | null | undefined {
  if (event.key === 'Backspace' || event.key === 'Delete') return null;
  if (event.ctrlKey || event.metaKey || event.key.length !== 1 || event.key === ' ') return undefined;
  return `${event.altKey ? 'Alt+' : ''}${event.key.toLowerCase()}`;
}

export function PaletteEditor({ workspaceId, compact }: { workspaceId?: string; compact?: boolean }) {
  const { entries } = usePalette(workspaceId);
  const [error, setError] = useState<string | null>(null);
  const change = (next: Parameters<typeof changePalette>[1]) => {
    if (!workspaceId) return;
    setError(null);
    void changePalette(workspaceId, next).catch(e => setError(e instanceof Error ? e.message : String(e)));
  };
  const set = (entry: PaletteEntry, patch: Partial<PaletteEntry>) => change({ set: [{ id: entry.id, ...patch }] });
  const move = (index: number, step: -1 | 1) => {
    const ids = entries.map(e => e.id);
    const to = index + step;
    if (to < 0 || to >= ids.length) return;
    [ids[index], ids[to]] = [ids[to], ids[index]];
    change({ reorder: ids });
  };
  if (!workspaceId) return <p className="kx-palette-empty">Open a workspace to change its highlight colours.</p>;
  return (
    <div className="kx-palette" data-compact={compact || undefined}>
      <ul className="kx-palette-list" aria-label="Highlight colours">
        {entries.map((entry, index) => (
          <li key={entry.id} className="kx-palette-entry">
            <label className="kx-palette-swatch" style={{ '--swatch': colorRgb(entry.id) } as CSSProperties} title="Colour">
              <input
                type="color"
                aria-label={`Colour of ${entry.name}`}
                value={rgbHex(colorRgb(entry.id))}
                onChange={e => set(entry, { hex: e.target.value, token: '' })}
              />
            </label>
            <input
              className="kx-palette-name"
              aria-label="Name"
              defaultValue={entry.name}
              key={`n${entry.name}`}
              onBlur={e => e.target.value.trim() && e.target.value.trim() !== entry.name && set(entry, { name: e.target.value.trim() })}
            />
            <input
              className="kx-palette-meaning"
              aria-label={`Meaning of ${entry.name}`}
              placeholder="Meaning"
              defaultValue={entry.meaning ?? ''}
              key={`m${entry.meaning ?? ''}`}
              onBlur={e => e.target.value.trim() !== (entry.meaning ?? '') && set(entry, { meaning: e.target.value.trim() })}
            />
            <input
              className="kx-palette-shortcut"
              aria-label={`Shortcut for ${entry.name}`}
              placeholder="Key"
              readOnly
              value={entry.shortcut ? entry.shortcut.replace(/^Alt\+/i, '⌥') : ''}
              onKeyDown={e => {
                const shortcut = shortcutFromKey(e.nativeEvent);
                if (shortcut === undefined) return;
                e.preventDefault();
                const taken = shortcut && entries.find(other => other.id !== entry.id && other.shortcut?.toLowerCase() === shortcut);
                if (taken) return setError(`${taken.name} already uses that key`);
                set(entry, { shortcut: shortcut ?? '' });
              }}
            />
            <span className="kx-palette-actions">
              <button type="button" aria-label={`Move ${entry.name} up`} title="Move up" disabled={index === 0} onClick={() => move(index, -1)}>
                <Glyph name="arrowUp" size={12} />
              </button>
              <button type="button" aria-label={`Move ${entry.name} down`} title="Move down" disabled={index === entries.length - 1} onClick={() => move(index, 1)}>
                <Glyph name="arrowDown" size={12} />
              </button>
              <button
                type="button"
                aria-label={`Remove ${entry.name}`}
                title="Remove (its highlights keep their colour)"
                disabled={entries.length <= 1}
                onClick={() => change({ remove: [entry.id] })}
              >
                <Glyph name="trash" size={12} />
              </button>
            </span>
          </li>
        ))}
      </ul>
      <div className="kx-palette-foot">
        <button type="button" className="kx-palette-add" onClick={() => change({ set: [{ name: 'New colour', hex: '#7a8a99' }] })}>
          <Glyph name="plus" size={12} />
          <span>Add colour</span>
        </button>
        {error && (
          <span className="kx-palette-error" role="alert">
            {error}
          </span>
        )}
      </div>
    </div>
  );
}
