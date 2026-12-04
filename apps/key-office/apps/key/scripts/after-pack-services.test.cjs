// node --test scripts/after-pack-services.test.cjs (KEY_KERNEL_EXECUTABLE: a built key-kernel-host)
const test = require("node:test");
const assert = require("node:assert");
const { mkdtempSync, mkdirSync, symlinkSync, writeFileSync, readFileSync } = require("node:fs");
const { execFileSync } = require("node:child_process");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { servicesFor, writeServices } = require("./after-pack-services.cjs");

const repo = resolve(__dirname, "../../../../..");
const kernel = process.env.KEY_KERNEL_EXECUTABLE ?? join(process.env.CARGO_TARGET_DIR ?? join(repo, "target"), "debug/key-kernel-host");

test("a shipped package's Services menu entries go into Info.plist", { skip: process.platform !== "darwin" }, () => {
  const res = mkdtempSync(join(tmpdir(), "key-services-"));
  mkdirSync(join(res, "backend"));
  symlinkSync(kernel, join(res, "backend/key-kernel-host"));
  symlinkSync(join(repo, "plugins"), join(res, "plugins"));
  const pkg = join(res, "plugin-packages/org.key.upper");
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, "manifest.json"), JSON.stringify({
    manifestVersion: 1, id: "org.key.upper", name: "Upper", version: "1.0.0", publisher: { id: "org.key", name: "Key" },
    description: "Test package.", license: "MIT", layer: "app", keyApi: "^0.1",
    runtime: { kind: "wasm", component: "u.wasm", world: "key:plugin/plugin@0.1.0" },
    permissions: [{ permission: { kind: "os", services: ["systemServices"] }, reason: "Offers a Services menu entry." }],
    contributes: {
      actions: [{ name: "org.key.upper.run", title: "Upper-case", description: "Upper-cases text.", mutates: false, params: { type: "object" }, result: { type: "object" } }],
      systemServices: [{ id: "upper", title: "Make Upper Case", action: "org.key.upper.run", returnsText: true }],
    },
  }));
  const services = servicesFor(res);
  assert.deepStrictEqual(services.map((s) => s.NSUserData), ["org.key.upper/upper"]);
  const plist = join(res, "Info.plist");
  writeFileSync(plist, '<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleName</key><string>Key</string></dict></plist>');
  writeServices(plist, services);
  const read = JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", plist], { encoding: "utf8" }));
  assert.strictEqual(read.NSServices[0].NSPortName, "KeyServices");
  assert.strictEqual(read.NSServices[0].NSMenuItem.default, "Make Upper Case");
  writeServices(plist, []);
  assert.ok(!readFileSync(plist, "utf8").includes("NSServices"));
});
