import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, mkdir, writeFile, symlink, rm, realpath } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { OfficeScope } from "../main/office-scope";
import { grant } from "../main/testing";
import { kernel } from "../../../apps/key-office/apps/key/src/main/kernel/client";
import type { ApiClient, ApiGrant } from "../ui/api";
// The kernel decides Office confinement (crates/key-kernel policy.rs); main supplies the facts.
const refused = (decision: { verdict: string; status?: number; message?: string }) => { if (decision.verdict === "refuse") throw Object.assign(new Error(decision.message), decision); };
async function confinePath(path: string, roots: string[], output = false) {
  const name = output ? "office.document.save" : "office.document.open";
  refused(await kernel().decide({ caller: { kind: "api", clientId: "c" }, grant: grant({ fileRoots: roots }) as ApiGrant, workspaceId: "w1", action: name, params: { path }, spec: { name, mutates: output, target: "office" } }));
}
const scopeOf = (scope: OfficeScope) => ({
  authorize: async (client: ApiClient, workspaceId: string, spec: { name: string }, params: Record<string, unknown>) => {
    const document = await scope.facts(workspaceId, params);
    refused(await kernel().decide({ caller: { kind: "api", clientId: client.id }, grant: client.grant, workspaceId, action: spec.name, params, spec: { name: spec.name, target: "office" }, facts: document ? { document } : {} }));
  },
});
const dirs: string[] = []; afterEach(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }))); });
const spec = (name: string) => ({ name });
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
    const office = new OfficeScope({ ownerOf: doc => doc === 1 ? "w2" : undefined, info: async () => ({ path: null }) }), scope = Object.assign(scopeOf(office), { completed: office.completed.bind(office), reset: office.reset.bind(office) });
    const client = { id: "c", name: "Agent", createdAt: "", grant: grant({ workspaceIds: ["w1"] }) };
    for (const doc of [1, 2]) await expect(scope.authorize(client, "w1", spec("office.document.info"), { doc })).rejects.toMatchObject({ status: 403 });
    scope.completed("w1", "office.document.new", {}, { doc: 2 }); await scope.authorize(client, "w1", spec("office.document.info"), { doc: 2 });
    scope.reset(); await expect(scope.authorize(client, "w1", spec("office.document.info"), { doc: 2 })).rejects.toMatchObject({ status: 403 });
  });
  it("requires explicit unrestricted scopes for generic nested action/path escapes", async () => {
    const scope = scopeOf(new OfficeScope({ ownerOf: () => "w1", info: async () => ({ path: null }) }));
    for (const name of ["office.batch.run", "office.engine.command", "office.engine.query"]) {
      for (const limited of [grant(), grant({ fileRoots: ["/"], workspaceIds: ["w1"] }), grant({ fileRoots: ["/"], actionNames: [name] })]) await expect(scope.authorize({ id: "c", name: "", createdAt: "", grant: limited }, "w1", spec(name), { doc: 1 })).rejects.toMatchObject({ status: 403 });
      await scope.authorize({ id: "c", name: "", createdAt: "", grant: grant({ fileRoots: ["/"] }) }, "w1", spec(name), { doc: 1 });
    }
  });
});
