// @ts-check
// The hidden pool page (plugins.md §3.3). It holds the one bridge port to Key's main process
// and starts a dedicated worker per plugin. It never reads a plugin's port: each arrives from
// main with the load message and is handed straight to that plugin's worker.
"use strict";
(() => {
  /** @type {Map<string, Worker>} */
  const workers = new Map();
  let bridged = false;
  window.addEventListener("message", (event) => {
    if (bridged || event.source !== window || event.data !== "key-plugin-pool:bridge" || event.ports.length !== 1) return;
    bridged = true;
    const bridge = event.ports[0];
    bridge.onmessage = ({ data, ports }) => {
      if (!data || typeof data !== "object") return;
      if (data.t === "load" && typeof data.id === "string" && typeof data.bundle === "string" && ports.length === 1) {
        workers.get(data.id)?.terminate();
        const started = performance.now();
        const worker = new Worker("key-plugin-pool://pool/worker.js", { name: data.id });
        // A worker's own postMessage reaches nobody: the page listens to errors only.
        worker.onerror = (error) => bridge.postMessage({ t: "worker-error", id: data.id, message: String(error.message ?? "error") });
        worker.onmessageerror = null;
        worker.postMessage({ bundle: data.bundle }, [ports[0]]);
        workers.set(data.id, worker);
        bridge.postMessage({ t: "loaded", id: data.id, ms: performance.now() - started });
      } else if (data.t === "terminate" && typeof data.id === "string") {
        workers.get(data.id)?.terminate();
        workers.delete(data.id);
      } else if (data.t === "stats") {
        const memory = /** @type {{ memory?: { usedJSHeapSize: number, totalJSHeapSize: number } }} */ (/** @type {unknown} */ (performance)).memory;
        bridge.postMessage({ t: "stats", workers: workers.size, heap: memory ? { used: memory.usedJSHeapSize, total: memory.totalJSHeapSize } : null });
      }
    };
    bridge.postMessage({ t: "bridged" });
  });
})();
