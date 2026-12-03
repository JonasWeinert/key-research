import { describe, expect, it, vi } from "vitest";
import { busyReporter, USER_BUSY_INTERVAL_MS } from "./user-busy";

describe("the user-busy signal", () => {
  it("sends at once, then at most once per interval", () => {
    let clock = 0;
    const send = vi.fn();
    const report = busyReporter(send, USER_BUSY_INTERVAL_MS, () => clock);
    report();
    report();
    expect(send).toHaveBeenCalledTimes(1);
    clock += USER_BUSY_INTERVAL_MS - 1;
    report();
    expect(send).toHaveBeenCalledTimes(1);
    clock += 1;
    report();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("keeps going when a send throws", () => {
    let clock = 0;
    const send = vi.fn(() => {
      throw new Error("no bridge");
    });
    const report = busyReporter(send, 100, () => clock);
    expect(() => report()).not.toThrow();
    clock += 100;
    report();
    expect(send).toHaveBeenCalledTimes(2);
  });
});
