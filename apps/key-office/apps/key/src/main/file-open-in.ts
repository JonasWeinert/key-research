// macOS application discovery/launch plumbing only; never starts an app during discovery.
import { readdir, readFile, mkdir, writeFile, rename } from "node:fs/promises";
import { join, dirname, extname, basename, resolve } from "node:path";
import { homedir } from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
export interface OpenInApp { id: string; title: string }
const EDITOR = /^(Visual Studio Code|Visual Studio Code - Insiders|Cursor|Zed|Sublime Text|RStudio|Positron|PyCharm(?: CE| Professional)?|IntelliJ IDEA(?: CE)?|WebStorm|Xcode|TextEdit|BBEdit|Nova|Emacs|MacVim|Windsurf)\.app$/i;
export interface OpenInOptions {
  settings: string;
  platform?: string;
  roots?: string[];
  list?: (path: string) => Promise<string[]>;
  launch?: (app: string, path: string) => Promise<void>;
  openDefault(path: string): Promise<void>;
  reveal(path: string): void;
}
export class FileOpenIn {
  private choices: Record<string, string> | undefined;
  private chain: Promise<void> = Promise.resolve();
  constructor(private options: OpenInOptions) {}
  async apps(): Promise<OpenInApp[]> {
    const out: OpenInApp[] = [{ id: "default", title: "Default app" }, { id: "finder", title: "Show in Finder" }];
    if ((this.options.platform ?? process.platform) !== "darwin") return out;
    const list = this.options.list ?? (async (path: string) => readdir(path));
    const roots = this.options.roots ?? ["/Applications", join(homedir(), "Applications"), "/System/Applications", "/Applications/Utilities", "/Developer/Applications"];
    for (const root of roots) for (const name of await list(root).catch(() => [])) {
      if (EDITOR.test(name)) out.push({ id: join(root, name), title: basename(name, ".app") });
    }
    return out.filter((app, index, all) => all.findIndex((a) => a.id === app.id) === index);
  }
  private async preferences() {
    if (!this.choices) { try { const value = JSON.parse(await readFile(this.options.settings, "utf8")); this.choices = value && typeof value === "object" && !Array.isArray(value) ? value : {}; } catch { this.choices = {}; } }
    return this.choices!;
  }
  async menu(path: string) {
    const apps = await this.apps(); const id = (await this.preferences())[extname(path).toLowerCase() || "<no-extension>"];
    return { apps, preferred: apps.some((app) => app.id === id) ? id : "default" };
  }
  async open(path: string, app: string, remember = true) {
    if (typeof path !== "string" || !path || !path.startsWith("/") || path.includes("\0")) throw Error("An absolute file path is required");
    const apps = await this.apps();
    if (!apps.some((a) => a.id === app)) throw Error("That application is no longer installed");
    if (app === "finder") { this.options.reveal(path); return; }
    if (app === "default") await this.options.openDefault(path);
    else if (this.options.launch) await this.options.launch(app, path);
    else await promisify(execFile)("/usr/bin/open", ["-a", app, "--", resolve(path)], { timeout: 10000 });
    if (remember) {
      this.chain = this.chain.catch(() => {}).then(async () => {
        const choices = await this.preferences(); choices[extname(path).toLowerCase() || "<no-extension>"] = app;
        await mkdir(dirname(this.options.settings), { recursive: true });
        const temp = `${this.options.settings}.saving`; await writeFile(temp, JSON.stringify(choices), { mode: 0o600 }); await rename(temp, this.options.settings);
      });
      await this.chain;
    }
  }
}
