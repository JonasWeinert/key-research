// Crash-isolation probe: exhausts its heap, spins forever, or answers.
"use strict";
const host = self.keyPluginHost;
host.listen((m) => {
  if (m.t === "activate") host.post({ t: "ready", protocol: 1, surfaces: [], actions: ["oom", "spin", "ping"] });
  if (m.t !== "action.run") return;
  if (m.name === "ping") host.post({ t: "action.result", id: m.id, ok: true, result: "pong" });
  if (m.name === "spin") for (;;) {}
  if (m.name === "oom") { const hoard = []; for (;;) hoard.push(new Array(1e6).fill(hoard.length)); }
});
