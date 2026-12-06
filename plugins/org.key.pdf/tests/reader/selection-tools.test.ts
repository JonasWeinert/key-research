import { expect, it, vi } from 'vitest';
import { contributedTools } from '../../ui/reader/ui/SelectionMenu';

it("adds the text/selection entries after the reader's own tools and lets go of the selection once one ran", () => {
  const run = vi.fn();
  const done = vi.fn();
  const tools = contributedTools([
    { label: 'Look up “memory”', icon: 'search', run },
    { label: 'Not now', disabled: true, run: vi.fn() },
    { label: 'Plugin action', icon: 'no-such-glyph', run: vi.fn() },
  ], done);
  expect(tools.map(tool => [tool.label, tool.icon ?? '', tool.text])).toEqual([['Look up “memory”', 'search', true], ['Plugin action', '', true]]);
  tools[0].run();
  expect(run).toHaveBeenCalledOnce();
  expect(done).toHaveBeenCalledOnce();
});
