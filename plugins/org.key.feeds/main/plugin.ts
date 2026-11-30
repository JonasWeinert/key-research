// org.key.feeds in main: the hosts' feed checks rest while the Mac is offline or saving power,
// and only the app can tell, so it says (`feeds_environment`) when a host starts and whenever
// that changes. "Saving power" is running on battery while the system throttles the CPU or runs
// hot. Started and stopped by the kernel with the plugin (main/app-plugins.ts); the checks
// themselves are the manifest's scheduled job (`feeds.poll`), which the kernel wakes.
import { net, powerMonitor } from "electron";
import type { MainPlugin } from "../../../apps/key-office/apps/key/src/main/app-plugins";

const plugin: MainPlugin = {
  id: "org.key.feeds",
  async activate(context) {
    let online = true;
    let battery = false;
    let throttled = false;
    const state = () => ({ online, lowPower: battery && throttled });
    const offPrelude = context.hostPrelude(() => ({ command: "feeds_environment", args: state() }));
    let last = "";
    const check = () => {
      online = net.isOnline();
      battery = powerMonitor.isOnBatteryPower();
      const now = JSON.stringify(state());
      if (now !== last) {
        last = now;
        void context.broadcast("feeds_environment", state()).catch(() => undefined);
      }
    };
    const thermal = (details: { state?: string }) => {
      throttled = details?.state === "serious" || details?.state === "critical";
      check();
    };
    const speed = (details: { limit?: number }) => {
      throttled = typeof details?.limit === "number" && details.limit < 100;
      check();
    };
    powerMonitor.on("on-battery", check);
    powerMonitor.on("on-ac", check);
    powerMonitor.on("resume", check);
    powerMonitor.on("thermal-state-change", thermal);
    powerMonitor.on("speed-limit-change", speed);
    const timer = setInterval(check, 60_000);
    timer.unref();
    check();
    return {
      async stop() {
        clearInterval(timer);
        powerMonitor.off("on-battery", check);
        powerMonitor.off("on-ac", check);
        powerMonitor.off("resume", check);
        powerMonitor.off("thermal-state-change", thermal);
        powerMonitor.off("speed-limit-change", speed);
        offPrelude();
      },
    };
  },
};
export default plugin;
