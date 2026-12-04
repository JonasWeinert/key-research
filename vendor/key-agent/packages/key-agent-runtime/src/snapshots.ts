// The files' contents before an agent writes them, so Key can put one file back.
// Each snapshot is two private files in the directory Key names for the session:
// `<id>.bin` (the contents) and `<id>.json` (path, whether it existed, digest).
// Key's core reads them back when the user reverts a file; nothing here restores.
import { createHash, randomBytes } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";

import type { EmitEvent } from "./types.ts";

/** Files larger than this are not kept: their revert is not offered. */
export const MAX_SNAPSHOT = 8 * 1024 * 1024;

export type SnapshotRecord = { path: string; existed: boolean; size: number; sha256: string };

export class Snapshots {
  private readonly taken = new Set<string>();

  constructor(
    private readonly directory: string | undefined,
    private readonly sessionId: string,
    private readonly cwd: string,
    private readonly emit: EmitEvent,
  ) {}

  get enabled() {
    return Boolean(this.directory);
  }

  /** Saves `path` as it is before `itemId` writes it. `contents` given: those are the
   *  contents before (null: the file did not exist); omitted: read from disk now. */
  take(itemId: string, path: string, contents?: string | Buffer | null): boolean {
    if (!this.directory) return false;
    const absolute = isAbsolute(path) ? path : resolve(this.cwd, path);
    const key = `${itemId}\u0000${absolute}`;
    if (this.taken.has(key)) return true;
    let data: Buffer | null;
    if (contents === undefined) {
      try {
        const stat = lstatSync(absolute);
        if (!stat.isFile() || stat.size > MAX_SNAPSHOT) return false;
        data = readFileSync(absolute);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") return false;
        data = null;
      }
    } else data = contents === null ? null : Buffer.isBuffer(contents) ? contents : Buffer.from(contents, "utf8");
    if (data && data.length > MAX_SNAPSHOT) return false;
    try {
      mkdirSync(this.directory, { recursive: true, mode: 0o700 });
      const id = `s-${randomBytes(12).toString("hex")}`;
      const body = data ?? Buffer.alloc(0);
      const record: SnapshotRecord = {
        path: absolute,
        existed: data !== null,
        size: body.length,
        sha256: createHash("sha256").update(body).digest("hex"),
      };
      writeFileSync(join(this.directory, `${id}.bin`), body, { mode: 0o600, flag: "wx" });
      writeFileSync(join(this.directory, `${id}.json`), JSON.stringify(record), { mode: 0o600, flag: "wx" });
      this.taken.add(key);
      this.emit({ type: "file.snapshot", sessionId: this.sessionId, itemId, path: absolute, snapshot: id, existed: record.existed });
      return true;
    } catch {
      return false;
    }
  }
}

/** Undoes a unified diff on `after`, the file as the diff left it. Null when the diff
 *  does not fit (the file changed since): then no revert is offered. */
export function reversePatch(after: string, diff: string): string | null {
  const lines = after.split("\n");
  const hunks: { start: number; before: string[]; after: string[] }[] = [];
  let current: (typeof hunks)[number] | null = null;
  for (const line of diff.split("\n")) {
    const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (header) {
      current = { start: Number(header[2]), before: [], after: [] };
      hunks.push(current);
      continue;
    }
    if (!current || line.startsWith("---") || line.startsWith("+++") || line.startsWith("\\")) continue;
    if (line.startsWith("+")) current.after.push(line.slice(1));
    else if (line.startsWith("-")) current.before.push(line.slice(1));
    else if (line.startsWith(" ") || line === "") {
      current.before.push(line.slice(1));
      current.after.push(line.slice(1));
    }
  }
  if (!hunks.length) return null;
  // A trailing empty context line from the diff's final newline is not part of a hunk.
  for (const hunk of hunks) {
    while (hunk.before.at(-1) === "" && hunk.after.at(-1) === "" && hunk.before.length && hunk.after.length) {
      hunk.before.pop();
      hunk.after.pop();
    }
  }
  let offset = 0;
  for (const hunk of hunks) {
    // "+c,0" places nothing after line c; otherwise the block starts at line c.
    const near = Math.max(0, (hunk.after.length ? hunk.start - 1 : hunk.start) + offset);
    const at = find(lines, hunk.after, near);
    if (at < 0) return null;
    lines.splice(at, hunk.after.length, ...hunk.before);
    offset += hunk.before.length - hunk.after.length;
  }
  return lines.join("\n");
}

function find(lines: string[], block: string[], near: number): number {
  if (!block.length) return Math.min(near, lines.length);
  const fits = (at: number) => at >= 0 && at + block.length <= lines.length && block.every((line, i) => lines[at + i] === line);
  for (let distance = 0; distance <= lines.length; distance++) {
    if (fits(near - distance)) return near - distance;
    if (fits(near + distance)) return near + distance;
  }
  return -1;
}
