import { describe, expect, it } from "vitest";
import { BACKGROUND_RETIRE_MS, IDLE_RETIRE_MS, retirable } from "./workspaces";

describe("retiring idle workspace hosts", () => {
  const now = 1_000_000;
  it("keeps a host a minute after a call made for a person, shown or not", () => {
    expect(retirable(now, now - IDLE_RETIRE_MS + 1, now - IDLE_RETIRE_MS + 1, false)).toBe(false);
    expect(retirable(now, now - IDLE_RETIRE_MS + 1, now - IDLE_RETIRE_MS + 1, true)).toBe(false);
  });
  it("lets a workspace no window shows go soon after background work's last call (a scheduled sync)", () => {
    // Only background calls (lastUsed never set): it goes 10 s after the last one.
    expect(retirable(now, 0, now - BACKGROUND_RETIRE_MS + 1, false)).toBe(false);
    expect(retirable(now, 0, now - BACKGROUND_RETIRE_MS, false)).toBe(true);
    // A sync every minute no longer keeps it up for good.
    expect(retirable(now, now - 5 * 60_000, now - 20_000, false)).toBe(true);
  });
  it("keeps a shown workspace's host while anything asks it, as before", () => {
    expect(retirable(now, 0, now - 20_000, true)).toBe(false);
    expect(retirable(now, 0, now - IDLE_RETIRE_MS, true)).toBe(true);
  });
});
