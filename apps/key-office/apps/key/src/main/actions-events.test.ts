import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { commandNotifications } from "./actions-events";
import { ActionCatalogueService, type ActionHosts } from "./actions";
import { EventBus } from "./kernel/bus";
import { kernel } from "./kernel/client";
import type { ActionReply } from "../shared/actions";

function notifications() {
  const events: [string, unknown?][] = [], followed: string[] = [];
  const bus = new EventBus(kernel);
  bus.on(event => { if (event.renderer) events.push([event.renderer, event.payload]); });
  return { events, followed, notify: commandNotifications({ bus, followSharedFiles: workspace => followed.push(workspace) }) };
}
it("preserves exact property definition notification targets and rename payloads", async () => {
  const fixture = notifications();
  await fixture.notify("workspace_save_attribute", { name: "Status" }, null, "one");
  await fixture.notify("workspace_rename_attribute", { name: "Status", newName: "Stage" }, { attribute: {} }, "two");
  await fixture.notify("workspace_delete_attribute", { name: "Stage", deleteValues: false }, 0, "two");
  expect(fixture.events).toEqual([
    ["property-definitions-changed", { workspaceId: "one", name: "Status", newName: undefined }],
    ["property-definitions-changed", { workspaceId: "two", name: "Status", newName: "Stage" }],
    ["property-definitions-changed", { workspaceId: "two", name: "Stage", newName: undefined }],
  ]); expect(fixture.followed).toEqual([]);
});
it("keeps note identities from the saved result, deletion fallbacks and backlink notifications", async () => {
  const fixture = notifications();
  await fixture.notify("store_note_save", { id: null, sourceId: "s" }, { id: "saved", sourceId: "s" }, "one");
  await fixture.notify("store_note_meta", { id: "saved" }, { id: "saved", sourceId: "s" }, "one");
  await fixture.notify("store_note_delete", { id: "saved" }, null, "one");
  expect(fixture.events).toEqual([
    ["note-changed", { workspaceId: "one", noteId: "saved", sourceId: "s" }], ["links-changed", { workspaceId: "one", command: "store_note_save" }],
    ["note-changed", { workspaceId: "one", noteId: "saved", sourceId: "s" }],
    ["library-changed", undefined], ["note-changed", { workspaceId: "one", noteId: "saved", sourceId: undefined }], ["links-changed", { workspaceId: "one", command: "store_note_delete" }],
  ]);
});
it("preserves undo review/file/metadata/property/link effects and tag definition conditions", async () => {
  const fixture = notifications(); await fixture.notify("store_undo", {}, { entry: null }, "one");
  expect(fixture.events).toEqual([
    ["review-changed", { workspaceId: "one" }], ["source-metadata-changed", { workspaceId: "one" }], ["library-changed", undefined],
    ["property-definitions-changed", { workspaceId: "one" }], ["links-changed", { workspaceId: "one", command: "store_undo" }],
  ]); expect(fixture.followed).toEqual(["one"]);
  fixture.events.length = 0;
  await fixture.notify("store_tag_apply_many", { operations: [{ property: { name: "Reviewed" } }] }, {}, "two");
  expect(fixture.events).toEqual([["library-changed", undefined], ["property-definitions-changed", { workspaceId: "two" }]]);
  fixture.events.length = 0; await fixture.notify("store_tag_apply_many", { operations: [{ tree: {} }] }, {}, "two"); expect(fixture.events).toEqual([["library-changed", undefined]]);
});
it("retains legacy review/file notifications and leaves reads silent", async () => {
  const fixture = notifications();
  for (const command of ["store_source", "workspace_attributes", "store_formula_analyze", "store_refresh", "review_get"]) await fixture.notify(command, {}, {}, "one");
  expect(fixture.events).toEqual([]); await fixture.notify("review_extraction_include", { reviewId: "rv" }, { added: 2 }, "one");
  expect(fixture.events).toEqual([["review-changed", { workspaceId: "one", reviewId: "rv" }], ["library-changed", undefined]]); expect(fixture.followed).toEqual([]);
  fixture.events.length = 0; await fixture.notify("store_merge_sources", {}, {}, "two");
  expect(fixture.events.map(e => e[0])).toEqual(["library-changed", "library-changed", "links-changed"]);
});
function catalogue(transport: ActionHosts["desktop"], fixture = notifications()) {
  const service = new ActionCatalogueService({ desktop: transport, office: { list: vi.fn(), run: vi.fn() }, completed: (dispatch, workspace, result) => fixture.notify(dispatch.command, dispatch.args, result, workspace) });
  // Replies come before delivery: these checks read the events once what was begun is delivered.
  const reply = service.reply.bind(service), run = service.run.bind(service);
  service.reply = async (...args) => { const answer = await reply(...args); await service.delivered(); return answer; };
  service.run = (async (...args: Parameters<typeof run>) => { const answer = await run(...args); await service.delivered(); return answer; }) as typeof service.run;
  return { service, ...fixture };
}
it("answers the caller before the command's facts are journaled and delivered, which follow in order", async () => {
  const transport = vi.fn(async (command: string, args: Record<string, unknown>): Promise<unknown> => command === "actions_list" ? desktop : { ok: true, result: { id: String((args.params as { body: string }).body), sourceId: null }, dispatch: { command: "store_note_save", args: {} } });
  const delivered: string[] = [];
  const gates: (() => void)[] = [];
  const service = new ActionCatalogueService({ desktop: transport as ActionHosts["desktop"], office: { list: vi.fn(), run: vi.fn() }, completed: (_dispatch, _workspace, result) => new Promise<void>(resolve => gates.push(() => { delivered.push((result as { id: string }).id); resolve(); })) });
  // A slow kernel or a long queue of host events: the reply does not wait for them.
  expect(await service.reply("note.save", { workspaceId: "one", body: "A" })).toEqual({ ok: true, result: { id: "A", sourceId: null } });
  expect(await service.reply("note.save", { workspaceId: "one", body: "B" })).toEqual({ ok: true, result: { id: "B", sourceId: null } });
  expect(delivered).toEqual([]);
  for (const open of gates) open();
  await service.delivered();
  expect(delivered).toEqual(["A", "B"]);
  // A completion that fails is reported, and later ones still go.
  const failing = new ActionCatalogueService({ desktop: transport as ActionHosts["desktop"], office: { list: vi.fn(), run: vi.fn() }, completed: () => { throw new Error("kernel down"); } });
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  expect(await failing.reply("note.save", { workspaceId: "one", body: "C" })).toMatchObject({ ok: true });
  await failing.delivered();
  expect(warn).toHaveBeenCalledWith(expect.stringContaining("store_note_save"), expect.any(Error));
  warn.mockRestore();
});
const desktopOnly = JSON.parse(readFileSync(new URL("../../../../../../crates/key-actions/fixtures/desktop.json", import.meta.url), "utf8"));
// The host lists its plugin packages' actions with its own (key-plugin): notes' `note.*` among them.
const notes = JSON.parse(readFileSync(new URL("../../../../../../plugins/org.key.notes/manifest.json", import.meta.url), "utf8")) as { contributes: { actions: Record<string, unknown>[] } };
const search = JSON.parse(readFileSync(new URL("../../../../../../plugins/org.key.search/manifest.json", import.meta.url), "utf8")) as { contributes: { actions: Record<string, unknown>[] } };
// The library's (its properties among them) are org.key.library's manifest's.
const library = JSON.parse(readFileSync(new URL("../../../../../../plugins/org.key.library/manifest.json", import.meta.url), "utf8")) as { contributes: { actions: Record<string, unknown>[] } };
const packaged = [...notes.contributes.actions, ...search.contributes.actions, ...library.contributes.actions];
const desktop = { ...desktopOnly, actions: [...desktopOnly.actions, ...packaged.map(a => ({ ...a, kinds: ["library"], contexts: ["workspace"], target: "desktop" }))] };
it("uses the host's validated dispatch after success and keeps metadata out of public results", async () => {
  const transport = vi.fn(async (command: string): Promise<unknown> => command === "actions_list" ? desktop : { ok: true, result: { attribute: { name: "Stage" } }, dispatch: { command: "workspace_rename_attribute", args: { name: "Status", newName: "Stage" } } });
  const fixture = catalogue(transport as ActionHosts["desktop"]);
  const reply = await fixture.service.reply("library.property.rename", { workspaceId: "two", name: "Status", newName: "Stage" });
  expect(reply).toEqual({ ok: true, result: { attribute: { name: "Stage" } } }); expect(fixture.events).toEqual([["property-definitions-changed", { workspaceId: "two", name: "Status", newName: "Stage" }]]);
});
it("does not broadcast failed actions or rejected requests", async () => {
  const transport = vi.fn(async (command: string): Promise<unknown> => command === "actions_list" ? desktop : { ok: false, error: { action: "note.save", code: "execution_failed", message: "Write failed" } });
  const fixture = catalogue(transport as ActionHosts["desktop"]);
  expect(await fixture.service.reply("note.save", { workspaceId: "one", body: "text" })).toMatchObject({ ok: false });
  expect(await fixture.service.reply("note.save", { workspaceId: "all", body: "text" })).toMatchObject({ ok: false }); expect(fixture.events).toEqual([]);
});
it("keeps out-of-order completions on each request's workspace and normalized saved note", async () => {
  const pending: ((reply: ActionReply) => void)[] = [];
  const transport = vi.fn(async (command: string): Promise<unknown> => command === "actions_list" ? desktop : new Promise<ActionReply>(resolve => pending.push(resolve)));
  const fixture = catalogue(transport as ActionHosts["desktop"]);
  const a = fixture.service.run("note.save", { workspaceId: "one", body: "A" }), b = fixture.service.run("note.save", { workspaceId: "two", body: "B" });
  await vi.waitFor(() => expect(pending).toHaveLength(2));
  pending[1]({ ok: true, result: { id: "b", sourceId: null }, dispatch: { command: "store_note_save", args: { body: "B" } } }); await b;
  pending[0]({ ok: true, result: { id: "a", sourceId: "s" }, dispatch: { command: "store_note_save", args: { body: "A" } } }); await a;
  expect(fixture.events.filter(e => e[0] === "note-changed")).toEqual([
    ["note-changed", { workspaceId: "two", noteId: "b", sourceId: undefined }], ["note-changed", { workspaceId: "one", noteId: "a", sourceId: "s" }],
  ]);
});
it("retains record and project notifications while workspace and analysis reads stay silent", async () => {
  for (const [action, command, args, events] of [
    ["library.record.save", "workspace_save_record", { id: "r", kind: "page", title: "Proof", properties: {}, body: "", expectedRevision: 1 }, ["library-changed"]],
    ["library.project.setMembership", "workspace_set_project_membership", { projectId: "p", recordId: "r", present: false }, ["library-changed"]],
    ["library.project.create", "workspace_create_project", { name: "Research" }, []],
    ["library.project.list", "workspace_projects", {}, []],
    ["library.record.get", "workspace_record", { id: "r" }, []],
    ["library.record.list", "workspace_records", { projectId: "p" }, []],
    ["workspace.settings.get", "store_workspace_settings", {}, []],
    ["workspace.settings.update", "store_workspace_settings", { patch: { lookups: false } }, []],
    ["search.analysis.get", "store_analysis", { id: "s" }, []],
    ["search.analysis.markdown", "store_markdown", { id: "s" }, []],
    ["fill.property.recipe.get", "workspace_agent_property", { name: "Topic" }, []],
    ["fill.property.recipe.save", "workspace_save_agent_property", { name: "Topic", config: { prompt: "Classify", inputs: ["title"] } }, []],
    ["fill.property.context", "workspace_agent_context", { hash: "source", inputs: ["title"] }, []],
    ["fill.property.apply", "workspace_apply_property_proposal", { hash: "source", name: "Flag", value: false, expectedValue: null, provenance: null }, []],
    ["fill.property.copyKnown", "workspace_fill_known_property", { hashes: ["source"], name: "Title", input: "title" }, []],
  ] as const) {
    const transport = vi.fn(async (method: string): Promise<unknown> => method === "actions_list" ? desktop : { ok: true, result: null, dispatch: { command, args } });
    const fixture = catalogue(transport as ActionHosts["desktop"]);
    expect(await fixture.service.reply(action, { workspaceId: "two", ...args })).toEqual({ ok: true, result: null });
    expect(transport).toHaveBeenLastCalledWith("actions_run", { action, params: { workspaceId: "two", ...args } }, "two");
    expect(fixture.events.map(event => event[0])).toEqual(events);
    expect(fixture.followed).toEqual([]);
  }
});
