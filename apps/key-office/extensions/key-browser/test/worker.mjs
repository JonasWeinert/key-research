import vm from "node:vm";
import { createRequire } from "node:module";
const browserCommands = createRequire(import.meta.url)("../../../apps/key/src/shared/browser-commands.json");
import { CommandRegistry } from "../../../apps/key/src/renderer/commands/registry.ts";
import { readFileSync } from "node:fs";
export function worker({ token, fetch = async () => ({ status: 204 }), setup } = {}) {
  const events = new Map();
  const event = name => ({ addListener(fn) { const prior = events.get(name); events.set(name, prior ? (...args) => { const a = prior(...args), b = fn(...args); return a ?? b; } : fn); } });
  const local = { token };
  const session = {};
  let reloads = 0;
  const storage = data => ({ get: async key => ({ [key]: data[key] }), set: async change => Object.assign(data, change), remove: async key => { delete data[key]; } });
  const chrome = {
    storage: { local: storage(local), session: storage(session) },
    runtime: { id: "key-test", getURL: path => `chrome-extension://key-test/${path}`, getManifest: () => ({ version: "0.4.0" }), reload: () => reloads++, onMessage: event("message"), onStartup: event("startup"), onInstalled: event("installed") },
    alarms: { create() {}, onAlarm: event("alarm") },
    tabs: { onUpdated: event("updated"), onCreated: event("created"), onRemoved: event("removed"), onActivated: event("activated") },
    webRequest: { onHeadersReceived: event("headers") },
  };
  setup?.(chrome);
  const context = vm.createContext({ KeyCommandRegistry: { CommandRegistry, browserCommands }, chrome, fetch, URL, URLSearchParams, Headers, TextDecoder, Blob, setTimeout, clearTimeout, console });
  vm.runInContext(readFileSync(new URL("../src/model.js", import.meta.url), "utf8"), context);
  vm.runInContext(readFileSync(new URL("../src/commands.js", import.meta.url), "utf8"), context);
  vm.runInContext(readFileSync(new URL("../src/pdf-bytes.js", import.meta.url), "utf8"), context);
  vm.runInContext(readFileSync(new URL("../src/save-model.js", import.meta.url), "utf8"), context);
  vm.runInContext(readFileSync(new URL("../src/panel-routing.js", import.meta.url), "utf8"), context);
  vm.runInContext(readFileSync(new URL("../src/panel-protocol.js", import.meta.url), "utf8"), context);
  vm.runInContext(readFileSync(new URL("../src/docs-oauth.js", import.meta.url), "utf8"), context);
  vm.runInContext(readFileSync(new URL("../src/item-types.js", import.meta.url), "utf8"), context);
  vm.runInContext(readFileSync(new URL("../src/capture-jobs.js", import.meta.url), "utf8"), context);
  vm.runInContext(readFileSync(new URL("../src/pill-detect.js", import.meta.url), "utf8"), context);
  vm.runInContext(readFileSync(new URL("../src/background.js", import.meta.url), "utf8"), context);
  return { context, events, local, session, chrome, get reloads() { return reloads; } };
}
