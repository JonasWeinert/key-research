import { describe, expect, it, vi } from "vitest";
import { userBusyBroadcaster, USER_BUSY_BROADCAST_MS } from "./user-busy";

describe("the user-busy broadcast", () => {
  it("reaches every host through one broadcast, throttled across windows", () => {
    let clock = 0;
    const broadcast = vi.fn(async () => []);
    const busy = userBusyBroadcaster(broadcast, USER_BUSY_BROADCAST_MS, () => clock);
    expect(busy()).toEqual({ sent: true });
    expect(busy()).toEqual({ sent: false });
    expect(broadcast).toHaveBeenCalledWith("processing_interaction", {});
    clock += USER_BUSY_BROADCAST_MS;
    expect(busy()).toEqual({ sent: true });
    expect(broadcast).toHaveBeenCalledTimes(2);
  });

  it("swallows a host that fails", async () => {
    const busy = userBusyBroadcaster(() => Promise.reject(new Error("gone")), 100, () => 0);
    expect(busy()).toEqual({ sent: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});
