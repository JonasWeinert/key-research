import { describe, expect, it } from "vitest";
import { IDLE_RETIRE_MS, retirable } from "./workspaces";

describe("retiring idle workspace hosts", () => {
  const now = 1_000_000;
  it("keeps a host a minute after a call made for a person, shown or not", () => {
    expect(retirable(now, now - IDLE_RETIRE_MS + 1, now - IDLE_RETIRE_MS + 1, false)).toBe(false);
    expect(retirable(now, now - IDLE_RETIRE_MS + 1, now - IDLE_RETIRE_MS + 1, true)).toBe(false);
  });
  it("lets a workspace no window shows go whatever background work asked it last", () => {
    // Only background calls (a scheduled sync, jobs in every running workspace): no wait.
    expect(retirable(now, 0, now, false)).toBe(true);
    expect(retirable(now, now - 5 * 60_000, now - 1_000, false)).toBe(true);
  });
  it("keeps a shown workspace's host while anything asks it, as before", () => {
    expect(retirable(now, 0, now - 20_000, true)).toBe(false);
    expect(retirable(now, 0, now - IDLE_RETIRE_MS, true)).toBe(true);
  });
});
