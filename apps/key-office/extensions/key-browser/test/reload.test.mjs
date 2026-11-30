import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { worker } from "./worker.mjs";
test("authenticated reload jobs reload the runtime without opening a tab", async () => {
  const w = worker();
  await vm.runInContext('begin({ kind: "reload" })', w.context);
  assert.equal(w.reloads, 1);
});
test("ordinary websites cannot pair or make the worker reload", async () => {
  const w = worker();
  const answer = w.events.get("message")({ keyPair: "secret", kind: "reload" }, { url: "https://hostile.example/" }, () => assert.fail());
  assert.equal(answer, undefined);
  assert.equal(w.reloads, 0);
  assert.equal(w.local.token, undefined);
});
test("a reload reinstalls content scripts once, without navigating or focusing tabs", async () => {
  const injected = [];
  const w = worker({ setup(api) {
    api.tabs.query = async () => [{ id: 1, url: "https://editor.test/" }, { id: 2, url: "http://127.0.0.1:47615/pair/fixture" }];
    api.scripting = { executeScript: async args => { injected.push(args); return []; } };
  } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(injected.length, 1);
  assert.equal(injected[0].target.tabId, 1);
  assert.equal(injected[0].target.allFrames, true);
  assert.ok(injected[0].files.includes("content.js"));
  await vm.runInContext("restoreContentScripts()", w.context);
  assert.equal(injected.length, 1, "ordinary worker wake-ups do not reinstall scripts");
});
test("reload waits for final PDF tab cleanup even after the bridge accepted its result", async () => {
  const removed = [];
  const w = worker({ setup(api) { api.tabs.remove = async id => removed.push(id); } });
  w.session.jobs = { 1: { id: "job" } };
  await vm.runInContext('begin({ kind: "reload" })', w.context);
  assert.equal(w.reloads, 0);
  assert.equal(w.session.reloadPending, true);
  await vm.runInContext('finish(1, "", "")', w.context);
  assert.deepEqual(removed, [1]);
  assert.equal(w.reloads, 1);
  assert.equal(w.session.reloadPending, undefined);
});
