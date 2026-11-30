// The preload of the hidden plugin pool renderer (plugins.md §3.3): it exposes nothing. Its one
// job is to hand the pool page its single bridge port to main; every plugin's port travels
// over that bridge.
import { ipcRenderer } from "electron";

ipcRenderer.once("key-plugin-pool:bridge", (event) => {
  window.postMessage("key-plugin-pool:bridge", window.location.origin, event.ports);
});
