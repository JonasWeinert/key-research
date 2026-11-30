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
