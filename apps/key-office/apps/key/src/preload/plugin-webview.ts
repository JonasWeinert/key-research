// The preload of a plugin webview (plugins.md §3.4): the page's one channel is a MessagePort to
// main's router, the same port API a worker has, handed over as the frozen `keyPluginHost`.
import { contextBridge, ipcRenderer } from "electron";

let port: MessagePort | undefined;
const listeners: ((message: unknown) => void)[] = [];
const queued: unknown[] = [];
ipcRenderer.once("key-plugin-webview:port", (event) => {
  port = event.ports[0];
  port.onmessage = ({ data }) => {
    if (listeners.length) for (const listener of listeners) listener(data);
    else queued.push(data);
  };
  for (const message of pending.splice(0)) port.postMessage(message);
});
const pending: unknown[] = [];
contextBridge.exposeInMainWorld("keyPluginHost", {
  post(message: unknown) {
    const copy = JSON.parse(JSON.stringify(message ?? null));
    if (port) port.postMessage(copy); else pending.push(copy);
  },
  listen(listener: (message: unknown) => void) {
    if (typeof listener !== "function") return;
    listeners.push(listener);
    for (const message of queued.splice(0)) listener(message);
  },
});
