import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, mkdir, writeFile, symlink, rm, realpath } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { confinePath, OfficeScope } from "./office-scope";
import { grant } from "./testing";
import type { ActionSpec } from "../../shared/actions";
const dirs: string[] = []; afterEach(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }))); });
const spec = (name: string) => ({ name, target: "office" }) as ActionSpec;
describe("Office external confinement", () => {
  it("allows canonical roots and new files, refusing siblings, traversal and symlink escapes", async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), "key-api-roots-"))); dirs.push(dir);
    const root = join(dir, "allowed"), other = join(dir, "allowed-sibling"); await mkdir(root); await mkdir(other);
    const file = join(root, "doc.docx"), outside = join(other, "secret.docx"); await writeFile(file, "doc"); await writeFile(outside, "secret");
    await confinePath(file, [root]); await confinePath(join(root, "new.docx"), [root], true);
    await symlink(other, join(root, "escape")); await symlink(join(other, "missing.docx"), join(root, "dangling.docx"));
    for (const path of [outside, join(root, "../allowed-sibling/secret.docx"), join(root, "escape/secret.docx"), join(root, "escape/new.docx"), join(root, "dangling.docx"), "relative.docx"]) await expect(confinePath(path, [root], true)).rejects.toMatchObject({ status: 403 });
    await expect(confinePath(file, [])).rejects.toMatchObject({ status: 403 });
  });
  it("checks live document ownership, tracks external documents and clears ownership after host restart", async () => {
    const scope = new OfficeScope({ ownerOf: doc => doc === 1 ? "w2" : undefined, info: async () => ({ path: null }) });
    const client = { id: "c", name: "Agent", createdAt: "", grant: grant({ workspaceIds: ["w1"] }) };
    for (const doc of [1, 2]) await expect(scope.authorize(client, "w1", spec("office.document.info"), { doc })).rejects.toMatchObject({ status: 403 });
    scope.completed("w1", "office.document.new", {}, { doc: 2 }); await scope.authorize(client, "w1", spec("office.document.info"), { doc: 2 });
    scope.reset(); await expect(scope.authorize(client, "w1", spec("office.document.info"), { doc: 2 })).rejects.toMatchObject({ status: 403 });
  });
  it("requires explicit unrestricted scopes for generic nested action/path escapes", async () => {
    const scope = new OfficeScope({ ownerOf: () => "w1", info: async () => ({ path: null }) });
    for (const name of ["office.batch.run", "office.engine.command", "office.engine.query"]) {
      for (const limited of [grant(), grant({ fileRoots: ["/"], workspaceIds: ["w1"] }), grant({ fileRoots: ["/"], actionNames: [name] })]) await expect(scope.authorize({ id: "c", name: "", createdAt: "", grant: limited }, "w1", spec(name), { doc: 1 })).rejects.toMatchObject({ status: 403 });
      await scope.authorize({ id: "c", name: "", createdAt: "", grant: grant({ fileRoots: ["/"] }) }, "w1", spec(name), { doc: 1 });
    }
  });
});
