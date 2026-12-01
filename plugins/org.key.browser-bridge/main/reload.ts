import { readFile } from "node:fs/promises";

/** Poll the built resources, not a source checkout: unpacked Chrome uses the app's copy.
 * Re-read by path because packaging replaces directories. A missing/partial build is ignored.
 * Retry changed builds until a paired browser is available and PDF jobs have finished. */
export function watchExtensionBuild(file: string, reload: () => number, every = 2000) {
  let previous: string | undefined;
  let reading = false;
  const check = async () => {
    if (reading) return;
    reading = true;
    try {
      const value = JSON.parse(await readFile(file, "utf8")) as { build?: string };
      if (!value.build || !/^[a-f0-9]{64}$/.test(value.build)) return;
      if (previous === undefined || (previous !== value.build && reload() > 0)) previous = value.build;
    } catch { /* not built yet, or being replaced */ }
    finally { reading = false; }
  };
  void check();
  const timer = setInterval(() => void check(), every);
  timer.unref();
  return () => clearInterval(timer);
}
