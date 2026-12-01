import { afterEach, describe, expect, it } from "vitest";
import { chmod, lstat, mkdir, mkdtemp, readlink, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CliInstaller } from "../main/install";

const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map(async (dir) => { await chmod(join(dir, "system"), 0o755).catch(() => undefined); await rm(dir, { recursive: true, force: true }); })); });

async function setup(path: string[] | null | "local" = []) {
  const home = await mkdtemp(join(tmpdir(), "key-cli-install-")); dirs.push(home);
  const binary = join(home, "Key.app/Contents/Resources/bin/key");
  await mkdir(join(home, "Key.app/Contents/Resources/bin"), { recursive: true });
  await writeFile(binary, "#!/bin/sh\n");
  const system = join(home, "system");
  await mkdir(system);
  const local = join(home, ".local/bin");
  const installer = new CliInstaller({ binary, home, shell: "/bin/zsh", shellPath: async () => path === "local" ? [local] : path, folders: [local, system] });
  return { home, binary, local, system, installer };
}

describe("installing the command-line tool", () => {
  it("links the bundled binary into ~/.local/bin, creating it, and removes only its own link", async () => {
    const { installer, local, binary } = await setup();
    const before = await installer.status();
    expect(before.locations[0]).toEqual({ dir: local, label: "~/.local/bin", writable: true, onPath: false, installed: "none" });
    expect(before.shell).toBe("zsh");
    const after = await installer.install(local);
    expect(await readlink(join(local, "key"))).toBe(binary);
    expect(after.locations[0]).toMatchObject({ installed: "key", target: binary });
    const removed = await installer.uninstall(local);
    expect(removed.locations[0].installed).toBe("none");
    await expect(lstat(join(local, "key"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("leaves another program called key alone, but replaces a stale link to an old key", async () => {
    const { installer, system, binary } = await setup([]);
    await writeFile(join(system, "key"), "other");
    expect((await installer.status()).locations[1]).toMatchObject({ installed: "other" });
    await expect(installer.install(system)).rejects.toThrow("another program");
    await installer.uninstall(system);
    expect((await lstat(join(system, "key"))).isFile()).toBe(true);
    await rm(join(system, "key"));
    await symlink("/Applications/Old Key.app/Contents/Resources/bin/key", join(system, "key"));
    await installer.install(system);
    expect(await readlink(join(system, "key"))).toBe(binary);
  });

  it("reports PATH membership and folders Key can't write", async () => {
    const { installer, system } = await setup(null);
    await chmod(system, 0o555);
    const status = await installer.status();
    expect(status.locations.map((l) => [l.onPath, l.writable])).toEqual([[null, true], [null, false]]);
    await expect(installer.install(system)).rejects.toThrow("can't write");
    await expect(installer.install("/etc")).rejects.toThrow("folders Settings offers");
    const onPath = await setup("local");
    expect((await onPath.installer.status()).locations[0].onPath).toBe(true);
  });

  it("refuses when the build has no binary", async () => {
    const { local } = await setup();
    const installer = new CliInstaller({ binary: null, home: "/nowhere", shell: "/bin/zsh", shellPath: async () => [], folders: [local] });
    await expect(installer.install(local)).rejects.toThrow("no command-line tool");
  });
});
