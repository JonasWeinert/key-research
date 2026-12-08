// Key Cite, the add-ins Key installs into Word and LibreOffice (integrations/word-key-cite,
// integrations/libreoffice-key-cite), through the shared installer (integrations/installer):
// where each app keeps its add-ins, how to put Key Cite there, and the sheets that offer it
// (`office.addin.setup`). Both insert citations in Key's format by default (one link per work),
// or in Zotero's (in Word also EndNote's) when a document is switched to it; Key builds them
// (`office.citation.field`).
//
// Word: Key writes the manifest into Word's sideload folder with the local API's address, which
// serves the task pane, and (while Word is closed) adds Key Cite to Word's Normal template, so
// every new document has the Key tab (word-template.ts; Key keeps a copy of the template first).
// Uninstall takes both out again. LibreOffice: Key runs LibreOffice's own `unopkg add` while it is closed;
// while it runs, the package waits in Office's folder and goes in when LibreOffice has closed.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { copyAtomic, installAddin, processRunning, quitByBundleId, restartApp, run, settleAddin, uninstallAddin, type AddinStatus, type ExternalApp } from "../../../integrations/installer/external-addin";
import { addKeyCite, normalTemplate, removeKeyCite, templateHasKeyCite } from "./word-template";

export const ADDIN_APPS = ["word", "libreoffice"] as const;
export type AddinApp = (typeof ADDIN_APPS)[number];

/** The local API's address and whether it is on, as Key's API plugin keeps them. */
export interface LocalApiState { enabled: boolean; port: number }

/** The local API's settings and connection file (`<user data>/plugins/org.key.api/`). */
export function localApiState(pluginsDir: string): LocalApiState {
  const read = (name: string) => {
    try {
      return JSON.parse(readFileSync(join(pluginsDir, "org.key.api", name), "utf8")) as Record<string, unknown>;
    } catch {
      return undefined;
    }
  };
  const connection = read("connection.json");
  const settings = read("settings.json");
  const port = [connection?.port, settings?.port].find((p): p is number => Number.isInteger(p) && (p as number) > 0 && (p as number) < 65536) ?? 47616;
  return { enabled: connection !== undefined || settings?.enabled === true, port };
}

const versionIn = (text: string, pattern: RegExp) => text.match(pattern)?.[1] ?? null;

/** Word: the manifest in its sideload folder, its task pane served by Key's local API, and Key
 *  Cite in Word's Normal template (copies of the template as it was go to `backups`). */
export function wordApp(api: () => LocalApiState, backups: string): ExternalApp {
  // A test run never touches the Mac's own Word (its template, its add-in folder) unless told to.
  const appPath = () => process.env.KEY_WORD_APP || (process.env.KEY_TEST_RUN_DIR ? "" : "/Applications/Microsoft Word.app");
  const manifestOf = (file: string) => (existsSync(file) && statSync(file).isDirectory() ? join(file, "manifest.xml") : file);
  const target = (wef: string) => join(wef, "key-cite.manifest.xml");
  const versionOf = (file: string) => {
    try {
      return versionIn(readFileSync(manifestOf(file), "utf8"), /<Version>([\d.]+)<\/Version>/);
    } catch {
      return null;
    }
  };
  return {
    name: "Word",
    location: () => (existsSync(appPath()) ? process.env.KEY_WORD_WEF || join(homedir(), "Library/Containers/com.microsoft.Word/Data/Documents/wef") : null),
    target,
    running: () => processRunning(join(appPath(), "Contents/MacOS/Microsoft Word")),
    versionOf,
    // Installed, and Normal.dotm does not carry Key Cite yet: it goes in while Word is closed.
    // An unreadable template is not pending: Key does not ask again on every status check.
    pending: (wef) => existsSync(target(wef)) && existsSync(normalTemplate()) && templateHasKeyCite() === false,
    prepare: (wef) => void addKeyCite(normalTemplate(), backups, versionOf(target(wef)) ?? "1.0.0.0"),
    install: (bundle, wef) => {
      const manifest = readFileSync(manifestOf(bundle), "utf8").replaceAll("{{ORIGIN}}", `http://127.0.0.1:${api().port}`);
      const target = join(wef, "key-cite.manifest.xml");
      mkdirSync(wef, { recursive: true });
      writeFileSync(`${target}.key-addin-tmp`, manifest);
      renameSync(`${target}.key-addin-tmp`, target);
    },
    uninstall: (wef) => {
      removeKeyCite(normalTemplate(), backups);
      rmSync(target(wef), { force: true });
    },
    quit: () => quitByBundleId("com.microsoft.Word"),
    open: () => run("open", [appPath()]),
  };
}

/** Key Cite's identifier in LibreOffice (integrations/libreoffice-key-cite/src/description.xml). */
const LIBREOFFICE_ID = "dev.key.cite";

/** LibreOffice: the extension installed with its own `unopkg add` while it is closed. `staging`
 *  holds a package that waits for LibreOffice to close. */
export function libreOfficeApp(staging: string): ExternalApp {
  const appPath = () => process.env.KEY_LIBREOFFICE_APP || (process.env.KEY_TEST_RUN_DIR ? "" : "/Applications/LibreOffice.app");
  const staged = join(staging, "key-cite.oxt");
  const unopkg = () => join(appPath(), "Contents/MacOS/unopkg");
  const running = () => processRunning(join(appPath(), "Contents/MacOS/soffice"));
  /** unopkg keeps each extension in a folder of its own under the profile's package cache. */
  const installed = (profile: string): string | null => {
    const cache = join(profile, "uno_packages/cache/uno_packages");
    try {
      for (const dir of readdirSync(cache)) if (existsSync(join(cache, dir, "key-cite.oxt"))) return join(cache, dir, "key-cite.oxt");
    } catch {
      // No package cache yet.
    }
    return null;
  };
  const add = () => {
    execFileSync(unopkg(), ["add", "--force", "--suppress-license", staged], { stdio: "ignore", timeout: 60_000 });
    rmSync(staged, { force: true });
  };
  return {
    name: "LibreOffice",
    location: () => (existsSync(appPath()) ? process.env.KEY_LIBREOFFICE_PROFILE || join(homedir(), "Library/Application Support/LibreOffice/4/user") : null),
    target: (profile) => installed(profile) ?? join(profile, "uno_packages/cache/uno_packages/key-cite.oxt"),
    running,
    versionOf: (file) => {
      try {
        const xml = statSync(file).isDirectory() ? readFileSync(join(file, "description.xml"), "utf8") : execFileSync("unzip", ["-p", file, "description.xml"], { encoding: "utf8" });
        return versionIn(xml, /<version value="([\d.]+)"/);
      } catch {
        return null;
      }
    },
    pending: () => existsSync(staged),
    install: (bundle) => {
      mkdirSync(dirname(staged), { recursive: true });
      copyAtomic(bundle, staged);
      if (!running()) add();
    },
    prepare: () => {
      if (existsSync(staged) && !running()) add();
    },
    // LibreOffice's own `unopkg remove`, by the extension's identifier (its description.xml).
    uninstall: () => {
      rmSync(staged, { force: true });
      execFileSync(unopkg(), ["remove", LIBREOFFICE_ID], { stdio: "ignore", timeout: 60_000 });
    },
    quit: () => quitByBundleId("org.libreoffice.script"),
    open: () => run("open", [appPath()]),
  };
}

export type AskSheet = (prompt: { message: string; detail: string; buttons: string[]; defaultId: number; cancelId: number }) => Promise<number | undefined>;

export interface OfficeAddinDependencies {
  /** The bundled add-in: Word's folder, LibreOffice's .oxt. */
  bundle(app: AddinApp): string | null;
  /** `<user data>/plugins`. */
  pluginsDir: string;
  /** Office's own folder (LibreOffice's waiting package). */
  directory: string;
  /** A native sheet on the front window; undefined when none is open. */
  ask?: AskSheet;
}

export interface AddinReport extends AddinStatus { app: AddinApp; localApi: LocalApiState }

const NAMES: Record<AddinApp, string> = { word: "Word", libreoffice: "LibreOffice" };

/** Key Cite's install for both apps: status, install, and the sheets that offer them. */
export class OfficeAddins {
  private readonly apps: Record<AddinApp, ExternalApp>;
  constructor(private readonly deps: OfficeAddinDependencies) {
    this.apps = { word: wordApp(() => localApiState(deps.pluginsDir), join(deps.directory, "word-normal-template")), libreoffice: libreOfficeApp(join(deps.directory, "addins")) };
  }

  private app(name: unknown): AddinApp {
    if (!ADDIN_APPS.includes(name as AddinApp)) throw new Error(`Name an app: ${ADDIN_APPS.join(" or ")}`);
    return name as AddinApp;
  }

  private report(app: AddinApp, status: AddinStatus): AddinReport {
    return { app, ...status, localApi: localApiState(this.deps.pluginsDir) };
  }

  status(name: unknown): AddinReport {
    const app = this.app(name);
    return this.report(app, settleAddin(this.apps[app], this.deps.bundle(app)));
  }

  install(name: unknown): AddinReport {
    const app = this.app(name);
    return this.report(app, installAddin(this.apps[app], this.deps.bundle(app)));
  }

  /** Takes Key Cite out of the app; the app must be closed (Word writes its template as it quits). */
  uninstall(name: unknown): AddinReport {
    const app = this.app(name);
    return this.report(app, uninstallAddin(this.apps[app], this.deps.bundle(app)));
  }

  async restart(name: unknown): Promise<AddinReport> {
    const app = this.app(name);
    return this.report(app, await restartApp(this.apps[app], this.deps.bundle(app)));
  }

  /** The sheets: what Key Cite is, Install (or Update), then Restart when the app is open. */
  async setup(name: unknown): Promise<AddinReport> {
    const app = this.app(name);
    const ask = this.deps.ask;
    const title = NAMES[app];
    let status = this.status(app);
    if (!ask) return status;
    const apiNote = status.localApi.enabled ? "" : "\n\nKey Cite talks to Key through the local API, which is off: turn it on in Settings › Local API & command line.";
    const where = app === "word" ? "Word gets a Key tab on its ribbon." : "Writer gets a Key menu.";
    if (status.state === "no-app") {
      await ask({ message: `${title} is not on this Mac`, detail: `Key Cite needs ${title} in the Applications folder.`, buttons: ["OK"], defaultId: 0, cancelId: 0 });
      return status;
    }
    if (status.state === "not-installed" || status.state === "outdated") {
      const verb = status.state === "outdated" ? "Update" : "Install";
      const answer = await ask({
        message: `${verb} Key Cite in ${title}?`,
        detail: `Key Cite searches your Key library from ${title} and inserts citations in Key's format. A document can switch to Zotero's format (in Word also EndNote's). ${where}${apiNote}`,
        buttons: [verb, "Cancel"], defaultId: 0, cancelId: 1,
      });
      if (answer !== 0) return status;
      try {
        status = this.install(app);
      } catch (e) {
        await ask({ message: `Key Cite could not be installed in ${title}`, detail: e instanceof Error ? e.message : String(e), buttons: ["OK"], defaultId: 0, cancelId: 0 });
        return this.status(app);
      }
      if (!status.running) {
        await ask({ message: `Key Cite is ready in ${title}`, detail: `${where} It shows the next time you open ${title}.${apiNote}`, buttons: ["OK"], defaultId: 0, cancelId: 0 });
        return status;
      }
    } else if (!status.running || status.state !== "pending") {
      await ask({ message: `Key Cite is installed in ${title}`, detail: `${where}${apiNote}`, buttons: ["OK"], defaultId: 0, cancelId: 0 });
      return status;
    }
    const restart = await ask({ message: `Restart ${title} to finish?`, detail: `${title} picks up Key Cite when it starts. Key quits it as you would, so it can ask to save your documents.`, buttons: [`Restart ${title}`, "Later"], defaultId: 0, cancelId: 1 });
    if (restart !== 0) return status;
    try {
      return await this.restart(app);
    } catch (e) {
      await ask({ message: `${title} did not restart`, detail: e instanceof Error ? e.message : String(e), buttons: ["OK"], defaultId: 0, cancelId: 0 });
      return this.status(app);
    }
  }
}

