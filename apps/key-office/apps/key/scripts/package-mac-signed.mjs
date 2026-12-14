// Packages Key.app signed with a Developer ID, hardened runtime and build/entitlements.mac.plist,
// notarizes it with a notarytool keychain profile and staples the ticket (`dist:mac:signed` runs
// it in place of the unsigned electron-builder step). Then it checks the result with codesign,
// spctl and stapler. PACKAGING.md, Signing, covers the one-time setup.
//   KEY_MAC_IDENTITY    the certificate, without "Developer ID Application: "
//   KEY_NOTARY_PROFILE  the profile saved with `xcrun notarytool store-credentials`
//   KEY_NOTARIZE=0      sign only (the app then opens only through Open Anyway)
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const appCandidates = process.arch === "arm64"
  ? [join(root, "release/mac-arm64/Key.app"), join(root, "release/mac/Key.app")]
  : [join(root, "release/mac/Key.app"), join(root, "release/mac-arm64/Key.app")];
const profile = process.env.KEY_NOTARY_PROFILE || "key-notary";
const notarize = process.env.KEY_NOTARIZE !== "0";

function fail(message) {
  console.error(message);
  process.exit(1);
}

const rawIdentities = execFileSync("security", ["find-identity", "-v", "-p", "codesigning"], { encoding: "utf8" });
const developerIds = [...rawIdentities.matchAll(/"Developer ID Application: ([^"]+)"/g)].map((m) => m[1]);
const identity = process.env.KEY_MAC_IDENTITY?.trim() || (developerIds.length === 1 ? developerIds[0] : "");
if (!identity) {
  const found = developerIds.length ? ` Found: ${developerIds.join(", ")}.` : " None found in keychain.";
  fail(`Set KEY_MAC_IDENTITY to the "Developer ID Application" identity (without prefix).${found}`);
}
if (!developerIds.includes(identity)) {
  fail(`No valid "Developer ID Application: ${identity}" in the keychain. Install the certificate and its key, or set KEY_MAC_IDENTITY.`);
}

const builder = createRequire(import.meta.url).resolve("electron-builder/cli.js");
const builderArgs = [builder, "--mac", "dir", `-c.mac.identity=${identity}`, "-c.mac.hardenedRuntime=true", `-c.mac.notarize=${notarize}`];
const env = { ...process.env };
if (notarize) env.APPLE_KEYCHAIN_PROFILE = profile;
else delete env.APPLE_KEYCHAIN_PROFILE;
execFileSync(process.execPath, builderArgs, { cwd: root, env, stdio: "inherit" });
const app = appCandidates.find((candidate) => existsSync(candidate));
if (!app) fail(`electron-builder made no Key.app at ${appCandidates.join(" or ")}.`);

execFileSync("codesign", ["--verify", "--deep", "--strict", "--verbose=2", app], { stdio: "inherit" });
if (notarize) {
  execFileSync("xcrun", ["stapler", "validate", app], { stdio: "inherit" });
  execFileSync("spctl", ["--assess", "--type", "execute", "--verbose=2", app], { stdio: "inherit" });
  console.log(`Key.app is signed by ${identity}, notarized and stapled.`);
} else {
  console.log(`Key.app is signed by ${identity}, not notarized (KEY_NOTARIZE=0).`);
}
