// @ts-check
// The bootstrap of one plugin's worker (plugins.md §3.3). Before the plugin's bundle runs it
//   - removes every channel to another plugin in the same renderer (storage, broadcast,
//     locks, nested workers) and every network API (the plugin's network is `key.net`),
//   - leaves the plugin one frozen channel, `keyPluginHost`, over its port to main,
// then imports the bundle once and removes `importScripts`.
"use strict";
self.onmessage = (event) => {
  self.onmessage = null;
  const port = event.ports[0];
  const bundle = event.data && event.data.bundle;
  if (!port || typeof bundle !== "string") return;

  const scope = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (self));
  /** Deletes a name from an object and everything on its prototype chain. */
  const remove = (/** @type {object | null} */ target, /** @type {string} */ name) => {
    for (let o = target; o; o = Object.getPrototypeOf(o)) {
      if (Object.prototype.hasOwnProperty.call(o, name)) {
        try { delete (/** @type {Record<string, unknown>} */ (o))[name]; } catch { /* non-configurable */ }
        if (Object.prototype.hasOwnProperty.call(o, name)) {
          try { Object.defineProperty(o, name, { value: undefined, writable: false, configurable: false }); } catch { /* frozen */ }
        }
      }
    }
  };
  const GLOBALS = [
    // Shared within an origin: storage, broadcast, locks, file systems.
    "BroadcastChannel", "indexedDB", "IDBFactory", "IDBDatabase", "IDBKeyRange", "IDBObjectStore", "IDBRequest", "IDBOpenDBRequest", "IDBTransaction", "IDBIndex", "IDBCursor", "IDBCursorWithValue", "IDBVersionChangeEvent",
    "caches", "CacheStorage", "Cache", "StorageManager", "StorageBucketManager", "StorageBucket", "LockManager", "Lock",
    "FileSystemHandle", "FileSystemDirectoryHandle", "FileSystemFileHandle", "FileSystemSyncAccessHandle", "FileSystemWritableFileStream",
    "webkitRequestFileSystem", "webkitRequestFileSystemSync", "webkitResolveLocalFileSystemURL", "webkitResolveLocalFileSystemSyncURL",
    // Nested workers would start with every API again.
    "Worker", "SharedWorker", "ServiceWorker", "ServiceWorkerContainer", "ServiceWorkerRegistration",
    // Network (CSP forbids it too).
    "fetch", "XMLHttpRequest", "XMLHttpRequestEventTarget", "XMLHttpRequestUpload", "WebSocket", "WebSocketStream", "EventSource", "WebTransport", "WebTransportError", "Request", "Response",
    "RTCPeerConnection", "RTCDataChannel", "RTCEncodedAudioFrame", "RTCEncodedVideoFrame", "BackgroundFetchManager", "PushManager", "PushSubscription",
    // Devices and the person's attention: the kernel's `os` services are the way.
    "Notification", "IdleDetector", "HID", "HIDDevice", "USB", "USBDevice", "Serial", "SerialPort", "Bluetooth", "NDEFReader", "CookieStore", "cookieStore",
    // The pool page's channel (its listener ignores it; removing it keeps that so).
    "postMessage", "onmessage", "onmessageerror",
  ];
  for (const name of GLOBALS) remove(self, name);
  for (const name of ["locks", "storage", "storageBuckets", "serviceWorker", "hid", "usb", "serial", "bluetooth", "permissions", "connection"]) remove(navigator, name);

  /** @type {((message: unknown) => void)[]} */
  const listeners = [];
  /** @type {unknown[]} */
  let queued = [];
  port.onmessage = (message) => {
    if (queued) queued.push(message.data);
    else for (const listener of listeners) listener(message.data);
  };
  Object.defineProperty(self, "keyPluginHost", {
    value: Object.freeze({
      post: (/** @type {unknown} */ message) => port.postMessage(message),
      listen: (/** @type {(message: unknown) => void} */ listener) => {
        listeners.push(listener);
        const backlog = queued;
        if (backlog) { queued = /** @type {never} */ (null); for (const m of backlog) listener(m); }
      },
    }),
    writable: false, configurable: false, enumerable: false,
  });
  const load = scope.importScripts;
  remove(self, "importScripts");
  try {
    /** @type {(url: string) => void} */ (load).call(self, bundle);
  } catch (error) {
    port.postMessage({ t: "log", level: "error", message: `The plugin failed to load: ${error instanceof Error ? error.message : String(error)}` });
  }
};
