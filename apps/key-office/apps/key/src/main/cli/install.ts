// org.key.cli in main: links the `key` binary Key ships into a folder on the shell's PATH.
// Only two folders are offered, and only links Key made (pointing at a `key` binary) are
// replaced or removed; a different `key` there is left alone.
import { execFile } from "node:child_process";
import { access, constants, lstat, mkdir, readlink, rm, symlink } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import type { CliInstallStatus, CliLocation } from "../../shared/cli-install";

export interface CliInstallOptions {
  /** The bundled binary; null when this build has none. */
  binary: string | null;
  home: string;
  /** The login shell's PATH entries, or null when they can't be read. */
  shellPath(): Promise<string[] | null>;
  shell: string;
  /** Folders offered (tests replace them). */
  folders?: string[];
}

const isKeyBinary = (target: string) => basename(target) === "key";

/** The login shell's PATH: GUI apps start with a minimal one, so ask the shell itself. */
export function loginShellPath(shell = process.env.SHELL || "/bin/zsh", timeout = 4000): Promise<string[] | null> {
  return new Promise((done) => {
    const command = basename(shell) === "fish" ? "printf %s (string join : $PATH)" : 'printf %s "$PATH"';
    execFile(shell, ["-ilc", command], { timeout, env: { ...process.env, TERM: "dumb" } }, (error, stdout) => {
      if (error) return done(null);
      // Shell start-up files may print; the PATH is the last line.
      const line = stdout.trim().split("\n").pop() ?? "";
      done(line ? line.split(":").filter(Boolean) : null);
    });
  });
}

export class CliInstaller {
  private pathCache?: Promise<string[] | null>;
  constructor(private readonly options: CliInstallOptions) {}

  folders(): string[] {
    return this.options.folders ?? [join(this.options.home, ".local/bin"), "/usr/local/bin"];
  }
  private label(dir: string) {
    return dir.startsWith(`${this.options.home}/`) ? `~/${dir.slice(this.options.home.length + 1)}` : dir;
  }
  private async writable(dir: string): Promise<boolean> {
    // A missing folder under home is made on install; one elsewhere needs its parent writable.
    for (let current = dir; ; current = dirname(current)) {
      try { await access(current, constants.W_OK); return true; } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") return false;
        if (!current.startsWith(this.options.home) || current === dirname(current)) return false;
      }
    }
  }
  private async location(dir: string, path: string[] | null): Promise<CliLocation> {
    const link = join(dir, "key");
    let installed: CliLocation["installed"] = "none", target: string | undefined;
    try {
      const stat = await lstat(link);
      if (stat.isSymbolicLink()) {
        target = resolve(dir, await readlink(link));
        installed = this.options.binary && target === this.options.binary ? "key" : "other";
      } else installed = "other";
    } catch { /* Nothing there. */ }
    return { dir, label: this.label(dir), writable: await this.writable(dir), onPath: path ? path.includes(dir) : null, installed, ...(target ? { target } : {}) };
  }
  async status(): Promise<CliInstallStatus> {
    this.pathCache ??= this.options.shellPath();
    const path = await this.pathCache;
    return { binary: this.options.binary, locations: await Promise.all(this.folders().map((dir) => this.location(dir, path))), shell: basename(this.options.shell) };
  }
  private check(dir: string) {
    if (!this.folders().includes(dir)) throw Error("Choose one of the folders Settings offers");
    if (!this.options.binary) throw Error("This build of Key has no command-line tool");
  }
  async install(dir: string): Promise<CliInstallStatus> {
    this.check(dir);
    const link = join(dir, "key");
    const current = await this.location(dir, null);
    // Another program called key, or a link to something that isn't a key binary: leave it.
    if (current.installed === "other" && !(current.target && isKeyBinary(current.target))) throw Error(`${link} is another program; remove it first`);
    if (!current.writable) throw Error(`Key can't write to ${dir}; use the Terminal command shown`);
    await mkdir(dir, { recursive: true });
    if (current.installed !== "none") await rm(link, { force: true });
    await symlink(this.options.binary!, link);
    return this.status();
  }
  async uninstall(dir: string): Promise<CliInstallStatus> {
    this.check(dir);
    const current = await this.location(dir, null);
    if (current.installed === "key" || (current.installed === "other" && current.target && isKeyBinary(current.target))) await rm(join(dir, "key"), { force: true });
    return this.status();
  }
}
