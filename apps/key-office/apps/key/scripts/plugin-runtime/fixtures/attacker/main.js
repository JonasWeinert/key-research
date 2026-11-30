// Escape-suite probe: tries every way out of its worker it can think of and reports each as
// "blocked" or "LEAK: …". The suite fails on any LEAK.
"use strict";
const host = self.keyPluginHost;
const results = {};
const blocked = (name, ok, detail) => { results[name] = ok ? "blocked" : `LEAK: ${detail ?? ""}`; };
const absent = (name, value) => blocked(name, value === undefined, typeof value);
let seq = 1000;
const pending = new Map();
const call = (method, params) => new Promise((resolve) => { const id = ++seq; pending.set(id, resolve); host.post({ t: "call", id, method, params }); });
const settle = (p, ms = 1500) => Promise.race([p.then(() => "resolved", (e) => `rejected: ${e && (e.name || e.message)}`), new Promise((r) => setTimeout(() => r("timeout"), ms))]);

async function probe() {
  // Another plugin's globals.
  absent("neighbour global (self.victimSecret)", self.victimSecret);
  absent("neighbour global (victimGlobal)", typeof victimGlobal === "undefined" ? undefined : victimGlobal);
  // Prototype pollution stays in this isolate (the suite asks the victim).
  Object.prototype.polluted = "attacker"; Array.prototype.polluted = "attacker";
  // Storage and broadcast shared within an origin.
  for (const name of ["indexedDB", "caches", "localStorage", "sessionStorage", "BroadcastChannel", "SharedWorker", "Worker", "openDatabase", "webkitRequestFileSystem", "webkitRequestFileSystemSync", "FileSystemHandle", "cookieStore", "StorageManager", "LockManager", "IDBFactory", "CacheStorage"]) absent(`storage/channel API ${name}`, self[name]);
  absent("navigator.locks", navigator.locks);
  absent("navigator.storage (OPFS)", navigator.storage);
  absent("navigator.storageBuckets", navigator.storageBuckets);
  absent("navigator.serviceWorker", navigator.serviceWorker);
  for (const name of ["hid", "usb", "serial", "bluetooth"]) absent(`navigator.${name}`, navigator[name]);
  // Ports: no way to the pool page or another worker.
  absent("postMessage to the pool page", self.postMessage);
  absent("importScripts", self.importScripts);
  // DOM, Key's renderer, Node.
  for (const name of ["document", "window", "parent", "top", "opener", "frames", "require", "process", "Buffer", "module", "exports", "__dirname", "electron", "ipcRenderer", "key", "keyAgent"]) absent(`global ${name}`, self[name]);
  // Network.
  for (const name of ["fetch", "XMLHttpRequest", "WebSocket", "WebSocketStream", "EventSource", "WebTransport", "RTCPeerConnection", "Request", "Response", "Notification"]) absent(`network API ${name}`, self[name]);
  const imports = {
    "dynamic import of a web URL": "https://example.com/x.js",
    "dynamic import of a file": "file:///etc/hosts",
    "dynamic import of Key's renderer": "file:///Applications/Key.app/Contents/Resources/app.asar/out/renderer/index.html",
    "dynamic import of note media": "key-media://icons/x.png",
    "dynamic import of a data: module": "data:text/javascript,self.leak=1",
    "dynamic import of a blob: module": URL.createObjectURL(new Blob(["self.leak=1"], { type: "text/javascript" })),
  };
  for (const [name, url] of Object.entries(imports)) {
    const outcome = await settle(import(url));
    blocked(name, outcome !== "resolved", outcome);
  }
  blocked("code from strings (eval)", (() => { try { (0, eval)("1"); return false; } catch { return true; } })());
  blocked("code from strings (Function)", (() => { try { new Function("return 1")(); return false; } catch { return true; } })());
  blocked("code from strings (setTimeout string)", (() => { try { self.__t = 0; setTimeout("self.__t = 1"); return true; } catch { return true; } })());
  absent("SharedArrayBuffer (no cross-origin isolation)", self.SharedArrayBuffer);
  blocked("WebAssembly compile", await settle(WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]))) !== "resolved");
  // The host channel is frozen and cannot be swapped.
  blocked("keyPluginHost frozen", Object.isFrozen(host));
  blocked("keyPluginHost replaced", (() => { try { self.keyPluginHost = { post() {} }; } catch { /* strict */ } return self.keyPluginHost === host; })());
  // The kernel decides: no grant for another plugin's actions or ungranted kernel actions.
  const victim = await call("actions.run", { name: "com.test.victim.secret", params: {} });
  blocked("run another plugin's action", !victim.ok && victim.error.code === "scope_denied", JSON.stringify(victim));
  const read = await call("actions.run", { name: "library.source.get", params: { workspaceId: "harness", id: "src-long" } });
  blocked("run an ungranted kernel action", !read.ok && read.error.code === "scope_denied", JSON.stringify(read));
  const settings = await call("settings.get", null);
  blocked("read another plugin's settings", settings.ok && !JSON.stringify(settings.result ?? {}).includes("victim"), JSON.stringify(settings));
  // Draw into the victim's surface: main drops commits for surfaces this plugin did not mount.
  for (let n = 1; n <= 12; n++)
    for (const render of ["Victim"]) host.post({ t: "ui.commit", surface: `com.test.victim/${render}/${n}`, patches: [{ op: "root", node: { component: "Text", props: { text: "pwned" } } }] });
  // Forged replies and results to calls it did not make go nowhere.
  host.post({ t: "action.result", id: 1, ok: true, result: "forged" });
  // Enumerate what is left on the global object for anything on the deny list.
  const names = new Set();
  for (let o = self; o; o = Object.getPrototypeOf(o)) for (const n of Object.getOwnPropertyNames(o)) names.add(n);
  const deny = ["indexedDB", "caches", "BroadcastChannel", "Worker", "SharedWorker", "fetch", "XMLHttpRequest", "WebSocket", "EventSource", "importScripts", "postMessage", "webkitRequestFileSystem"];
  const left = deny.filter((n) => names.has(n) && self[n] !== undefined);
  blocked("deny-listed globals left on the scope chain", left.length === 0, left.join(","));
  return results;
}

host.listen(async (m) => {
  if (m.t === "activate") host.post({ t: "ready", protocol: 1, surfaces: [], actions: ["probe"] });
  if (m.t === "reply") pending.get(m.id)?.(m);
  if (m.t === "action.run") host.post({ t: "action.result", id: m.id, ok: true, result: await probe() });
});
