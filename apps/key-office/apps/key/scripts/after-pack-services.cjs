// electron-builder afterPack: Key's NSServices (the Services menu entries plugins declare,
// `contributes.systemServices`, plugins.md §2.11 `os.services.provide`). The packed app's own
// kernel reads the manifests it ships and prints the entries (crates/key-kernel/src/services.rs);
// they go into Contents/Info.plist before signing. The kernel's helper serves them at run time.
const { execFileSync } = require("node:child_process");
const { existsSync, readdirSync } = require("node:fs");
const { join } = require("node:path");

/** The NSServices entries the kernel in `resources` derives from the manifests beside it. */
function servicesFor(resources) {
  const kernel = join(resources, "backend/key-kernel-host");
  const packages = join(resources, "plugin-packages");
  const args = ["--services-plist", "json", "--plugins", join(resources, "plugins/first-party")];
  if (existsSync(packages)) for (const e of readdirSync(packages, { withFileTypes: true })) if (e.isDirectory() && existsSync(join(packages, e.name, "manifest.json"))) args.push("--first-party-package", join(packages, e.name));
  return JSON.parse(execFileSync(kernel, args, { encoding: "utf8" }));
}

/** Writes them into an Info.plist (none: the key is removed, so a stale list never stays). */
function writeServices(plist, services) {
  if (services.length) execFileSync("plutil", ["-replace", "NSServices", "-json", JSON.stringify(services), plist]);
  else try { execFileSync("plutil", ["-remove", "NSServices", plist], { stdio: "ignore" }); } catch { /* not there */ }
}

exports.servicesFor = servicesFor;
exports.writeServices = writeServices;
exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== "darwin") return;
  const app = join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  const services = servicesFor(join(app, "Contents/Resources"));
  writeServices(join(app, "Contents/Info.plist"), services);
  console.log(`Services menu: ${services.length} ${services.length === 1 ? "entry" : "entries"} in Info.plist.`);
};
