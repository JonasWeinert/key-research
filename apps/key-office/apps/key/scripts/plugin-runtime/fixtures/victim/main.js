// Escape-suite target: keeps secrets in every place a neighbour might look.
"use strict";
self.victimSecret = "victim-secret";
globalThis.victimGlobal = { secret: "victim-secret" };
const received = [];
const tryIt = (fn) => { try { return fn(); } catch (e) { return String(e && e.message); } };
// Whatever storage exists, the victim writes into it (none should).
tryIt(() => self.indexedDB && self.indexedDB.open("victim-db"));
tryIt(() => self.caches && self.caches.open("victim-cache"));
tryIt(() => { if (self.BroadcastChannel) { const c = new BroadcastChannel("key"); c.onmessage = (e) => received.push(e.data); } });
const host = self.keyPluginHost;
host.listen((m) => {
  if (m.t === "activate") host.post({ t: "ready", protocol: 1, surfaces: ["Victim"], actions: ["secret", "proto", "received"] });
  if (m.t === "ui.mount") host.post({ t: "ui.commit", surface: m.surface, patches: [{ op: "root", node: { component: "Text", props: { text: "victim-owned" } } }] });
  if (m.t === "action.run") {
    const result = m.name === "secret" ? "victim-secret" : m.name === "proto" ? { polluted: ({}).polluted ?? null, arrayPolluted: [].polluted ?? null } : { received };
    host.post({ t: "action.result", id: m.id, ok: true, result });
  }
});
