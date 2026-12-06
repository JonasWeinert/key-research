// Installs an add-in Key carries into another app on this Mac (Zotero's Key Sync, Key Cite for
// Word and for LibreOffice), so nobody has to find the file and drag it somewhere. One shape for
// every app: find where the app keeps its add-ins, copy the bundled file there atomically (or run
// the app's own installer), tell the states apart, and restart the app politely — a normal quit,
// so it can ask to save — when it only reads its add-ins as it starts.
//
// What differs per app is an `ExternalApp`: where its add-ins go, how to read a version, whether
// it keeps a registry of add-ins (Zotero's extensions.json), edits it needs while closed, and how
// to quit and open it. Nothing here launches an app or installs anything by itself: each step is
// one the person asked for in Key.
import { execFile, execFileSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export type AddinState =
  /** The app (or its add-in folder) is not on this Mac. */
  | "no-app"
  | "not-installed"
  /** An older version is installed. */
  | "outdated"
  /** The file is in place; the app turns it on at its next start. */
  | "pending"
  | "installed"
  /** Installed but switched off in the app. */
  | "disabled"
  /** The app switched it off: it is newer than the add-in says it supports. */
  | "incompatible";

export interface AddinStatus {
  state: AddinState;
  running: boolean;
  /** Where the app keeps its add-ins (Zotero: the profile), or null. */
  location: string | null;
  installedVersion: string | null;
  bundledVersion: string | null;
}

/** What the app itself records about an installed add-in, when it keeps a registry. */
export interface Registered { version?: string; userDisabled?: boolean; appDisabled?: boolean }

export interface ExternalApp {
  /** For messages: "Zotero", "Word", "LibreOffice". */
  name: string;
  /** Where the add-in goes; null when the app is not on this Mac. */
  location(): string | null;
  /** The installed add-in's path in `location`. */
  target(location: string): string;
  running(): boolean;
  /** The version of an add-in file (the bundled one or the installed one). */
  versionOf(file: string): string | null;
  /** The app's own record of the add-in, for apps that keep one (else the file decides). */
  registered?(location: string): Registered | undefined;
  /** Whether a new version waits for the app to close before it goes in (LibreOffice's unopkg). */
  pending?(location: string): boolean;
  /** Puts the bundle in place; the default copies the file (or folder) atomically to `target`. */
  install?(bundle: string, location: string): void;
  /** While the app is closed: edits it needs to pick the add-in up at its next start. */
  prepare?(location: string): void;
  /** While the app is closed and the add-in is known to it: undo what `prepare` changed. */
  restore?(location: string): void;
  /** Takes the add-in out (the app is closed); the default removes `target`. */
  uninstall?(location: string): void;
  /** Asks the app to quit as the person would. */
  quit(): Promise<void>;
  open(): Promise<void>;
}

/** Whether version a is newer than b ("1.0.10" > "1.0.9"). */
export const newer = (a: string, b: string) => {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
};

/** Whether a process whose command line contains `pattern` runs. */
export function processRunning(pattern: string): boolean {
  try {
    execFileSync("pgrep", ["-f", pattern], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export const run = (cmd: string, args: string[], timeout = 15_000) =>
  new Promise<void>((resolve, reject) => execFile(cmd, args, { timeout }, (e) => (e ? reject(e) : resolve())));

/** Copies a file or folder to `to` through a temporary name beside it, so the app never sees half of it. */
export function copyAtomic(from: string, to: string) {
  mkdirSync(dirname(to), { recursive: true });
  const temp = `${to}.key-addin-tmp`;
  rmSync(temp, { recursive: true, force: true });
  if (statSync(from).isDirectory()) {
    cpSync(from, temp, { recursive: true });
    rmSync(to, { recursive: true, force: true });
  } else copyFileSync(from, temp);
  renameSync(temp, to);
}

export function addinStatus(app: ExternalApp, bundle: string | null): AddinStatus {
  const location = app.location();
  const running = app.running();
  const bundledVersion = bundle ? app.versionOf(bundle) : null;
  if (!location) return { state: "no-app", running, location, installedVersion: null, bundledVersion };
  const file = app.target(location);
  const fileVersion = existsSync(file) ? app.versionOf(file) : null;
  const entry = app.registered?.(location);
  const installedVersion = app.registered ? (entry?.version ?? null) : fileVersion;
  let state: AddinState;
  if (app.pending?.(location)) state = "pending";
  else if (!fileVersion) state = "not-installed";
  else if (bundledVersion && newer(bundledVersion, fileVersion)) state = "outdated";
  else if (app.registered && (!entry || entry.version !== fileVersion)) state = "pending";
  else if (entry?.userDisabled) state = "disabled";
  else if (entry?.appDisabled) state = "incompatible";
  else state = "installed";
  return { state, running, location, installedVersion, bundledVersion };
}

/** Applies pending edits when the app is closed, so a quit-and-reopen by hand works too. */
export function settleAddin(app: ExternalApp, bundle: string | null): AddinStatus {
  const status = addinStatus(app, bundle);
  try {
    if (status.location && !status.running) {
      if (status.state === "pending") app.prepare?.(status.location);
      else if (status.state === "installed" || status.state === "disabled" || status.state === "incompatible") app.restore?.(status.location);
    }
  } catch (e) {
    console.warn(`${app.name} add-in:`, e);
  }
  return status;
}

/** Puts the add-in in place; when the app is closed it is ready for its next start. */
export function installAddin(app: ExternalApp, bundle: string | null): AddinStatus {
  if (!bundle || !existsSync(bundle)) throw new Error(`Key could not find its ${app.name} add-in.`);
  const location = app.location();
  if (!location) throw new Error(`Key could not find ${app.name} on this Mac.`);
  if (app.install) app.install(bundle, location);
  else copyAtomic(bundle, app.target(location));
  return settleAddin(app, bundle);
}

/** Takes the add-in out while the app is closed (it would keep or rewrite what it has open). */
export function uninstallAddin(app: ExternalApp, bundle: string | null): AddinStatus {
  const location = app.location();
  if (!location) throw new Error(`Key could not find ${app.name} on this Mac.`);
  if (app.running()) throw new Error(`Quit ${app.name} first, then remove Key Cite.`);
  if (app.uninstall) app.uninstall(location);
  else rmSync(app.target(location), { recursive: true, force: true });
  return addinStatus(app, bundle);
}

/** Quits the app the way the person would (it may ask to save), then starts it again. */
export async function restartApp(app: ExternalApp, bundle: string | null, wait = { timeout: 30_000, poll: 300, settle: 500 }): Promise<AddinStatus> {
  if (app.running()) {
    await app.quit().catch(() => {});
    const until = Date.now() + wait.timeout;
    while (app.running() && Date.now() < until) await new Promise((r) => setTimeout(r, wait.poll));
    if (app.running()) throw new Error(`${app.name} did not quit. Quit it yourself, then open it again.`);
    // Apps write their settings as they quit; give the files a moment.
    await new Promise((r) => setTimeout(r, wait.settle));
  }
  return openApp(app, bundle);
}

export async function openApp(app: ExternalApp, bundle: string | null): Promise<AddinStatus> {
  settleAddin(app, bundle);
  await app.open();
  return addinStatus(app, bundle);
}

/** Quits a Mac app by bundle id through Apple Events, as its Quit menu item would. */
export const quitByBundleId = (bundleId: string) => run("osascript", ["-e", `tell application id "${bundleId}" to quit`]);

/**
 * A file of an add-in Key carries (`integrations/<name>`, built into its `dist/`): in the packaged
 * app's resources (`addins/<name>/<file>`, from package.json's extraResources), else in the
 * checkout, built on demand by the add-in's build.mjs.
 */
export function bundledAddin(name: string, file: string, where: { packaged: boolean; resources?: string; appPath: string }): string | null {
  if (where.packaged) {
    const packaged = join(where.resources ?? "", "addins", name, file);
    return where.resources && existsSync(packaged) ? packaged : null;
  }
  const root = resolve(where.appPath, "../../../../integrations", name);
  const built = join(root, "dist", file);
  if (!existsSync(built) && existsSync(join(root, "build.mjs"))) {
    try {
      execFileSync(process.execPath, [join(root, "build.mjs")], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdio: "ignore" });
    } catch (e) {
      console.warn(`Could not build ${name}:`, e);
    }
  }
  return existsSync(built) ? built : null;
}
