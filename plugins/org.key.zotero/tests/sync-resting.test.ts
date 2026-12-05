// The Key Sync timer and retired hosts: a workspace whose host is not running (no window shows it,
// the registry retired it) is asked at most every five minutes by the timer, so background sync
// does not start its host again at Zotero's steady pace; a forced run (focus, wake) asks it now.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { RESTING, startZoteroPluginSync } from "../main/sync";

vi.mock("electron", () => ({ app: { on: vi.fn(), off: vi.fn(), isPackaged: false, getAppPath: () => "/nowhere" } }));

it("asks a resting workspace only at the resting pace, a running one at Zotero's", async () => {
  const folder = (name: string) => {
    const root = mkdtempSync(join(tmpdir(), `key-zotero-${name}-`));
    mkdirSync(join(root, ".key"));
    writeFileSync(join(root, ".key", "zotero-sync.sqlite"), "");
    return root;
  };
  const shown = { id: "shown", root: folder("shown"), running: true };
  const resting = { id: "resting", root: folder("resting"), running: false };
  let now = 1_000_000;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  const run = vi.fn(async () => ({ ran: false, nextMs: 15_000 }));
  const sync = startZoteroPluginSync({
    run,
    workspaces: async () => [shown, resting],
    changed: () => {},
    check: () => {},
    ipc: { handle: vi.fn(), removeHandler: vi.fn() },
    runJobNow: async () => null,
  });
  const asked = () => run.mock.calls.map((c) => (c as unknown as [string, { workspaceId: string }])[1].workspaceId);
  // First run: both are asked (the resting one has never been).
  expect(await sync.job()).toEqual({ synced: 0, nextRunInMs: 15_000 });
  expect(asked()).toEqual(["shown", "resting"]);
  // Fifteen seconds on: only the running host; the resting one waits.
  now += 15_000;
  await sync.job();
  expect(asked().slice(2)).toEqual(["shown"]);
  // Its resting pace reached: asked again (its host starts for it and retires after).
  now += RESTING;
  await sync.job();
  expect(asked().slice(3)).toEqual(["shown", "resting"]);
  // A forced run (a window's focus, a wake) asks it at once.
  now += 1_000;
  await sync.wake();
  expect(asked().slice(5)).toEqual(["shown", "resting"]);
  // Only resting workspaces left: the next run comes when one is due.
  shown.running = false;
  now += 1_000;
  const next = await sync.job();
  expect(next.nextRunInMs).toBe(RESTING - 1_000);
  sync.stop();
});
