/** The `key` command line against a real loopback API: KEY_API_SOCKET_TESTS=1, like B2's socket
 *  suite. One composed LocalApiRuntime on 127.0.0.1 (KEY_CLI_TEST_PORT, default 47627) with the
 *  real catalogue, dispatcher, pairing and SSE, and an in-memory desktop host standing in for
 *  key-desktop-host (fixture DOI, no network). The built binary runs as a child process:
 *  KEY_CLI_BIN, or <repo>/target/debug/key (`cargo build --manifest-path plugins/org.key.cli/crates/key-cli/Cargo.toml`).
 *  No window opens; the token goes to a temporary file instead of the Keychain. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { ActionCatalogueService, type ActionHosts } from "../../../apps/key-office/apps/key/src/main/actions";
import { UiActions, type UiWindowHost } from "../../../apps/key-office/apps/key/src/main/actions-ui";
import type { ActionCatalogue } from "../../../apps/key-office/apps/key/src/shared/actions";
import type { UiWindow } from "../../../apps/key-office/apps/key/src/shared/actions-ui";
import { LocalApiRuntime } from "../../org.key.api/main/runtime";
import { packageDesktopSpecs } from "../../org.key.api/main/testing";

const port = Number(process.env.KEY_CLI_TEST_PORT ?? 47627);
const repo = fileURLToPath(new URL("../../../", import.meta.url));
const binary = process.env.KEY_CLI_BIN ?? join(repo, "target/debug/key");

const source = (id: string, title: string, year: number) => ({ id, kind: "reference", itemType: "article", title, year, containerTitle: "Nature", doi: `10.1000/${id}`, creators: [{ family: "Walker", given: "M." }, { family: "Stickgold", given: "R." }], tags: [], collections: [] });
const library = [source("s1", "Sleep and memory consolidation", 2017), source("s2", "Dreams and learning", 2019)];

describe.skipIf(process.env.KEY_API_SOCKET_TESTS !== "1")("key command line over a real loopback API", async () => {
  let dir: string, runtime: LocalApiRuntime;
  const calls: { action: string; params: Record<string, unknown> }[] = [];
  const confirm = vi.fn(async () => false);
  const ask = vi.fn(async () => ({ response: 0, checked: true, workspaceId: "w1" }));
  const env = () => ({ ...process.env, KEY_API_URL: `http://127.0.0.1:${port}`, KEY_CLI_TOKEN_FILE: join(dir, "token"), KEY_CLI_CONFIG_DIR: join(dir, "config"), KEY_USER_DATA: join(dir, "user-data"), NO_COLOR: "1", KEY_API_TOKEN: "", KEY_WORKSPACE: "" });
  // Asynchronous: the API serves from this same process, so a blocking spawn would stall it.
  const exec = (args: string[], input?: string, environment: NodeJS.ProcessEnv = env()) => new Promise<{ code: number | null; out: string; err: string; json: () => any }>((done) => {
    const child = spawn(binary, args, { env: environment });
    let out = "", err = "";
    child.stdout.on("data", (chunk) => { out += chunk; });
    child.stderr.on("data", (chunk) => { err += chunk; });
    child.on("close", (code) => done({ code, out, err, json: () => JSON.parse(out) }));
    // A command that exits before reading its input closes the pipe: not an error here.
    child.stdin.on("error", () => {});
    child.stdin.end(input ?? "");
  });
  const key = exec;
  const last = (action: string) => [...calls].reverse().find((call) => call.action === action);
  /** What `key <args>` shows on a terminal: run in a pty (Python's pty module), headless. */
  const onTerminal = (args: string[], extra: NodeJS.ProcessEnv = {}) => new Promise<string>((done) => {
    const child = spawn("/usr/bin/python3", ["-c", "import os,pty,sys\npid,fd=pty.fork()\nif pid==0: os.execv(sys.argv[1],sys.argv[1:])\nout=b''\nwhile True:\n  try: d=os.read(fd,4096)\n  except OSError: break\n  if not d: break\n  out+=d\nsys.stdout.buffer.write(out)", binary, ...args], { env: { ...env(), COLUMNS: "90", ...extra } });
    let text = "";
    child.stdout.on("data", (chunk) => { text += chunk; });
    child.on("close", () => done(text));
    child.stdin.on("error", () => {});
    child.stdin.end();
  });

  beforeAll(async () => {
    if (!existsSync(binary)) throw Error(`Build the CLI first: ${binary} is missing`);
    dir = await mkdtemp(join(tmpdir(), "key-cli-socket-"));
    const catalogue: ActionCatalogue = JSON.parse(readFileSync(join(repo, "crates/key-actions/fixtures/desktop.json"), "utf8"));
    // As the host lists them: the plugin packages' actions from their manifests (key-plugin `specs`).
    catalogue.actions.push(...packageDesktopSpecs());
    const results: Record<string, (p: Record<string, unknown>) => unknown> = {
      "library.source.search": () => ({ hits: library.map((s, i) => ({ sourceId: s.id, title: s.title, score: 1 - i / 10, source: s, passages: [{ snippet: "during [[sleep]] the brain", page: 3 }] })), notes: [], files: [], semantic: false }),
      "library.source.get": (p) => library.find((s) => s.id === p.id) ?? null,
      "library.collection.list": () => [{ id: "c1", name: "Thesis", parentId: null }, { id: "c2", name: "Chapter 1", parentId: "c1" }],
      "library.collection.create": (p) => ({ id: "c9", name: p.name, parentId: p.parentId ?? null }),
      "library.collection.setMembership": (p) => (p.ids as string[]).length,
      "library.scholarly.lookup": (p) => p.resource === "10.1000/fixture" ? { title: "A fixture paper", authors: ["Ada Lovelace"], year: 1843, journal: "Notes", doi: "10.1000/fixture" } : { title: null },
      "library.source.ingest": (p) => ({ state: "library", sourceId: "s3", source: { id: "s3", title: (p.candidate as { title: string }).title }, created: true, existed: false }),
      "library.source.tag": (p) => (p.ids as string[]).length,
      "library.cite.render": () => ({ citations: [{ text: "(Walker & Stickgold, 2017)" }], bibliography: { text: "Walker, M., & Stickgold, R. (2017). Sleep and memory consolidation. Nature.", html: "<div>…</div>", entries: [] }, missing: [], style: { id: "apa" } }),
      "library.bibliography.copy": () => "@article{walker2017,\n  title = {Sleep and memory consolidation}\n}\n",
      "library.bibliography.export": () => ({ count: 2, text: "@article{walker2017}\n@article{walker2019}\n" }),
      "library.bibliography.exportText": (p) => p.format === "endnote-xml" ? { count: 2, text: "<xml><records/></xml>\n" } : { count: 2, text: "@article{walker2017}\n@article{walker2019}\n" },
      "library.import.files": (p) => (p.paths as string[]).map((path) => ({ hash: "ab12", id: "s5", title: path.split("/").pop()!.replace(".pdf", ""), existing: true })),
      "library.source.importUrl": (p) => ({ id: "s6", kind: "web", title: "A web page", url: p.url, tags: [], collections: [] }),
      "library.tag.list": () => ({ tags: [{ name: "sleep", count: 2 }], items: [], sourceCount: 2, tree: {} }),
      "note.list": () => [{ id: "n1", title: "Reading notes", body: "# Notes\n", sourceId: null, createdAt: 0, updatedAt: 0 }],
      "library.canvas.get": () => null,
      "library.record.get": () => null,
      "note.get": (p) => p.id === "n1" ? { id: "n1", title: "Reading notes", body: "# Notes\n", sourceId: null, createdAt: 0, updatedAt: 0 } : null,
      "note.save": (p) => ({ id: p.id ?? "n2", title: p.title ?? "Untitled", body: p.body, sourceId: p.sourceId ?? null, createdAt: 0, updatedAt: 1 }),
      "library.record.list": () => [{ id: "d1", kind: "database", title: "Reading log", properties: { table: true }, body: "", revision: 1, updatedAt: 0, documentHash: null }],
      "database.open": () => ({ schema: { columns: [{ id: "title", name: "Title", type: "title" }, { id: "c1", name: "Pages", type: "number" }], titleColumn: "title", views: [] }, revision: 5, rowCount: 1 }),
      "database.window": () => ({ revision: 5, total: 1, rows: [{ id: "r1", rank: "a0", cells: { title: "Walker 2017", c1: 12 } }], groups: [], resolvedRefs: [] }),
      "database.rankBetween": () => "a1",
      "database.apply": (p) => ({ revision: 6, rows: [{ id: "r2", cells: (p.ops as { cells: unknown }[])[0].cells }], deletedRowIds: [], entry: null }),
    };
    const desktop = vi.fn(async (command: string, args: { action: string; params: Record<string, unknown> }) => {
      if (command === "actions_list") return catalogue;
      calls.push({ action: args.action, params: args.params });
      const run = results[args.action];
      return run ? { ok: true, result: run(args.params) } : { ok: false, error: { action: args.action, code: "execution_failed", message: "Not in this test host" } };
    });
    const window: UiWindow = { windowId: 1, workspaceId: "w1", focused: true, groups: [{ groupId: "g1", tabIds: ["t1"], activeTabId: "t1" }], tabs: [{ tabId: "t1", groupId: "g1", title: "Sources", views: [{ viewId: "v1", kind: "sources", title: "Sources", workspaceId: "w1" }] }], activeTabId: "t1", activeViewId: "v1" } as UiWindow;
    const host = { snapshot: () => structuredClone(window), openSource: vi.fn(async (source: unknown) => { calls.push({ action: "ui.openSource", params: source as Record<string, unknown> }); }), openContent: vi.fn(async (_w: string, content: unknown) => { calls.push({ action: "ui.openContent", params: content as Record<string, unknown> }); }) } as unknown as UiWindowHost;
    const ui = new UiActions({ windows: () => [host], renderer: vi.fn() });
    const service = new ActionCatalogueService({ desktop: desktop as unknown as ActionHosts["desktop"], office: { list: async () => [], run: vi.fn() }, ui });
    runtime = new LocalApiRuntime({
      directory: join(dir, "user-data/plugins/org.key.api"), catalogue: service, workspaceExists: async (id) => id === "w1" || id === "w2",
      officeOwner: () => undefined, officeInfo: async () => ({ path: null }), confirm, version: "9.9.9",
      workspaces: async () => [{ id: "w1", name: "Thesis" }, { id: "w2", name: "Teaching" }], ask,
    });
    await runtime.start();
    await runtime.settings.configure({ enabled: true, port });
  });
  afterAll(async () => { await runtime?.stop(); if (dir) await rm(dir, { recursive: true, force: true }); });

  it("finds Key through the connection file and reports not paired", async () => {
    const connection = JSON.parse(await readFile(join(dir, "user-data/plugins/org.key.api/connection.json"), "utf8"));
    expect(connection).toMatchObject({ port, appVersion: "9.9.9" });
    const { KEY_API_URL: _url, ...withoutUrl } = env();
    const status = await exec(["status", "--json"], undefined, withoutUrl);
    expect(status.code).toBe(4);
    const report = status.json();
    expect(report.app).toMatchObject({ running: true, version: "9.9.9", source: "connection file", url: `http://127.0.0.1:${port}` });
    expect(report.auth).toEqual({ paired: false, connected: false });
    expect(report.error.class).toBe("unauthorized");
    expect((await key(["search", "sleep"])).code).toBe(4);
  });

  it("says when Key isn't running", async () => {
    const status = await key(["status", "--json", "--url", "http://127.0.0.1:47698"]);
    expect(status.code).toBe(3);
    expect(status.json().app.running).toBe(false);
    expect((await key(["actions", "--url", "127.0.0.1:47698"])).err).toContain("Key isn't running");
  });

  it("pairs through Key's sheet and stores the token", async () => {
    const login = await key(["login", "--json", "--name", "key on test"]);
    expect(login.code, login.out + login.err).toBe(0);
    expect(login.json()).toMatchObject({ client: { name: "key on test" }, grant: { readOnly: false, workspaceIds: null }, workspace: { id: "w1", name: "Thesis" }, tokenStore: "token file" });
    expect(ask).toHaveBeenCalledTimes(1);
    expect((await readFile(join(dir, "token"), "utf8"))).toMatch(/^key_/);
    const status = await key(["status", "--json"]);
    expect(status.code).toBe(0);
    expect(status.json()).toMatchObject({ auth: { connected: true, client: { name: "key on test" } }, workspace: { id: "w1", name: "Thesis" } });
    expect((await key(["status"])).out).toContain("connected as “key on test”");
  });

  it("lists, describes and runs any action, validating first", async () => {
    const actions = (await key(["actions", "library.collection.*", "--json"])).json();
    expect(actions.actions.map((a: { name: string }) => a.name)).toContain("library.collection.create");
    const described = (await key(["describe", "library.collection.create", "--json"])).json();
    expect(described.example).toEqual({ name: "Reading list" });
    expect((await key(["describe", "library.collection.create"])).out).toContain("key run library.collection.create --name 'Reading list'");
    const created = await key(["run", "library.collection.create", "--name", "Methods", "--json"]);
    expect(created.code).toBe(0);
    expect(created.json()).toEqual({ id: "c9", name: "Methods", parentId: null });
    expect(last("library.collection.create")?.params).toEqual({ workspaceId: "w1", name: "Methods" });
    const fromStdin = await key(["run", "library.collection.create", "-", "--json"], '{"name":"From stdin"}');
    expect(fromStdin.json().name).toBe("From stdin");
    const before = calls.length;
    const typo = await key(["run", "library.collection.create", "--nme", "X", "--json"]);
    expect(typo.code, typo.out + typo.err).toBe(6);
    expect(typo.json().error).toMatchObject({ class: "validation", code: "invalid_params" });
    const wrong = await key(["run", "library.collection.create", "--json", "{\"name\":3}"]);
    expect(wrong.code, wrong.out + wrong.err).toBe(6);
    expect(calls.length).toBe(before);
    expect((await key(["run", "library.nope"])).code).toBe(7);
  });

  it("searches with filters", async () => {
    const search = await key(["search", "sleep", "--author", "Walker", "--year", "2015-2020", "--collection", "Thesis/Chapter 1", "-n", "5", "--json"]);
    expect(search.code).toBe(0);
    expect(last("library.source.search")?.params).toMatchObject({ text: "sleep", limit: 5, yearFrom: 2015, yearTo: 2020, collectionId: "c2", filters: [{ field: "creator", value: "Walker", op: "contains" }] });
    expect(search.json()).toMatchObject({ query: "sleep", count: 2, results: [{ id: "s1", title: "Sleep and memory consolidation", authors: ["Walker, M.", "Stickgold, R."], year: 2017, venue: "Nature" }, { id: "s2" }] });
    const plain = (await key(["search", "sleep"])).out.trim().split("\n");
    expect(plain[0]).toBe("s1\t2017\tWalker & Stickgold\tSleep and memory consolidation");
  });

  it("adds a fixture DOI with metadata, into a collection with tags", async () => {
    const add = await key(["add", "https://doi.org/10.1000/fixture", "--collection", "Thesis", "--tags", "sleep,to-read", "--json"]);
    expect(add.code).toBe(0);
    expect(add.json()).toEqual({ added: [{ input: "https://doi.org/10.1000/fixture", id: "s3", title: "A fixture paper", state: "library", existed: false }], failed: [] });
    expect(last("library.source.ingest")?.params).toMatchObject({ candidate: { kind: "reference", title: "A fixture paper", doi: "10.1000/fixture", authors: ["Ada Lovelace"], year: 1843, containerTitle: "Notes" }, target: { to: "collection", collectionId: "c1" }, origin: { kind: "cli" } });
    expect(last("library.source.tag")?.params).toMatchObject({ ids: ["s3"], add: ["sleep", "to-read"] });
    const missing = await key(["add", "10.1000/unknown", "--json"]);
    expect(missing.code).toBe(7);
    expect(missing.json().failed[0].error.code).toBe("lookup_failed");
  });

  it("cites and exports", async () => {
    const cite = await key(["cite", "s1", "--style", "apa", "--json"]);
    expect(cite.json()).toMatchObject({ format: "text", style: "apa", text: "Walker, M., & Stickgold, R. (2017). Sleep and memory consolidation. Nature." });
    expect(last("library.cite.render")?.params).toMatchObject({ ids: ["s1"], style: "apa", bibliography: true });
    expect((await key(["cite", "s1", "s2", "--inline"])).out.trim()).toBe("(Walker & Stickgold, 2017)");
    expect((await key(["cite", "s1", "-f", "bibtex"])).out).toContain("@article{walker2017");
    const file = join(dir, "thesis.bib");
    const exported = await key(["bib", "export", "--collection", "Thesis", "--format", "bibtex", "-o", file, "--json"]);
    expect(exported.json()).toEqual({ format: "bibtex", count: 2, path: file, collection: "Thesis" });
    expect(await readFile(file, "utf8")).toBe("@article{walker2017}\n@article{walker2019}\n");
    // Through the text-only export, which writes nothing in Key: the CLI writes the file.
    expect(last("library.bibliography.exportText")?.params).toEqual({ workspaceId: "w1", format: "bibtex", scope: { collectionId: "c1" } });
    expect(last("library.bibliography.export")).toBeUndefined();
    const xml = await key(["bib", "export", "--ids", "s1,s2", "--format", "endnote-xml"]);
    expect(xml.out).toBe("<xml><records/></xml>\n");
  });

  it("adds a file and a web page and reports the ids Key gave them", async () => {
    const pdf = join(dir, "Walker 2017.pdf");
    await writeFile(pdf, "%PDF-1.7");
    const file = await key(["add", pdf, "--json"]);
    expect(file.json()).toEqual({ added: [{ input: pdf, id: "s5", title: "Walker 2017", state: "library", existed: true }], failed: [] });
    const page = await key(["add", "https://example.org/page", "--tags", "web", "--json"]);
    expect(page.json()).toEqual({ added: [{ input: "https://example.org/page", id: "s6", title: "A web page", state: "library", existed: false }], failed: [] });
    expect(last("library.source.tag")?.params).toMatchObject({ ids: ["s6"], add: ["web"] });
  });

  it("manages collections, tags, notes and databases", async () => {
    expect((await key(["collections"])).out).toBe("c1\tThesis\nc2\tThesis/Chapter 1\n");
    expect((await key(["collections", "add", "Chapter 1", "s1", "s2", "--json"])).json()).toEqual({ collection: { id: "c2", path: "Thesis/Chapter 1" }, changed: 2, present: true });
    expect((await key(["tags", "--json"])).json()).toEqual({ tags: [{ name: "sleep", count: 2, parent: null }] });
    expect((await key(["notes", "show", "n1"])).out).toBe("# Notes\n");
    expect((await key(["notes", "append", "n1", "More", "thoughts."])).code).toBe(0);
    expect(last("note.save")?.params).toMatchObject({ id: "n1", body: "# Notes\n\nMore thoughts.\n" });
    expect((await key(["notes", "show", "n9"])).code).toBe(7);
    expect((await key(["db", "query", "Reading log", "--where", "Pages>10", "--json"])).json()).toMatchObject({ database: { id: "d1" }, total: 1, rows: [{ id: "r1", cells: { Title: "Walker 2017", Pages: 12 } }] });
    expect(last("database.window")?.params).toMatchObject({ view: { filter: { kind: "all", filters: [{ kind: "condition", column: "c1", op: "greater", value: 12 - 2 }] } } });
    expect((await key(["db", "add", "Reading log", "Dement 1999", "--set", "Pages=30", "--json"])).json()).toMatchObject({ row: { id: "r2" }, revision: 6 });
    expect(last("database.apply")?.params).toMatchObject({ databaseId: "d1", baseRevision: 5, ops: [{ type: "addRow", rank: "a1", cells: { title: "Dement 1999", c1: 30 } }] });
  });

  it("opens a source in the workspace's window", async () => {
    const open = await key(["open", "s1", "--read", "--json"]);
    expect(open.code).toBe(0);
    expect(open.json()).toEqual({ opened: { id: "s1", kind: "source", title: "Sleep and memory consolidation", windowId: 1, read: true } });
    expect(last("ui.openSource")?.params).toMatchObject({ workspaceId: "w1", sourceId: "s1", read: true });
    // Without --read it is still the source page.
    expect((await key(["open", "s2", "--json"])).code).toBe(0);
    expect(last("ui.openSource")?.params).toMatchObject({ workspaceId: "w1", sourceId: "s2" });
  });

  it("resolves an id to its kind and reports one that names nothing", async () => {
    const note = await key(["open", "n1", "--json"]);
    expect(note.json()).toEqual({ opened: { id: "n1", kind: "note", title: "Reading notes", windowId: 1, read: false } });
    expect(last("ui.openContent")?.params).toMatchObject({ section: "note", noteId: "n1" });
    const unknown = await key(["open", "0123456789abcdef01234567"]);
    expect(unknown.code).toBe(7);
    expect(unknown.err).toContain("No source, note, canvas or record `0123456789abcdef01234567`");
    expect(unknown.err).not.toContain("Invalid content view");
  });

  it("confirms an action that answers nothing instead of printing null", async () => {
    const piped = await key(["run", "library.source.get", "--id", "missing"]);
    expect(piped.code).toBe(0); expect(piped.out).toBe("");
    expect((await key(["run", "library.source.get", "--id", "missing", "--json"])).out.trim()).toBe("null");
    // On a real terminal (a pty): a done line, never "null".
    const shown = await onTerminal(["run", "library.source.get", "--id", "missing"]);
    expect(shown.replaceAll("\r", "").trim()).toBe("✓ Get source: done");
  });

  it("follows Key's confirmation for destructive actions", async () => {
    expect((await key(["run", "note.delete", "--id", "n1", "--yes", "--json"])).json().error.code).toBe("yes_not_allowed");
    const denied = await key(["run", "note.delete", "--id", "n1"]);
    expect(denied.code).toBe(5);
    expect(denied.err).toContain("Allow “");
    expect(confirm).toHaveBeenCalled();
  });

  it("streams events", async () => {
    const child = spawn(binary, ["watch", "--json"], { env: env() });
    let text = "";
    child.stdout.on("data", (chunk) => { text += chunk; });
    await vi.waitFor(() => expect(runtime.events.streams().size).toBeGreaterThan(0), { timeout: 5000 });
    runtime.changed("w1", "library.sources");
    await vi.waitFor(() => expect(text).toContain("library.sources"), { timeout: 5000 });
    child.kill();
    expect(JSON.parse(text.trim().split("\n")[0])).toMatchObject({ event: "change", data: { workspaceId: "w1", name: "library.sources" } });
  });

  it("serves MCP over stdio", async () => {
    const child = spawn(binary, ["mcp"], { env: env() });
    let text = "";
    child.stdout.on("data", (chunk) => { text += chunk; });
    const send = (message: unknown) => child.stdin.write(`${JSON.stringify(message)}\n`);
    send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } });
    await vi.waitFor(() => expect(text).toContain('"id":1'), { timeout: 5000 });
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
    send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    await vi.waitFor(() => expect(text).toContain('"id":2'), { timeout: 5000 });
    // Tool names have `_` for `.`; the workspace `key mcp` serves is filled in.
    send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "library_collection_list", arguments: {} } });
    await vi.waitFor(() => expect(text).toContain('"id":3'), { timeout: 5000 });
    child.stdin.end();
    const replies = text.trim().split("\n").map((line) => JSON.parse(line));
    expect(replies.find((r) => r.id === 1).result.serverInfo).toBeDefined();
    const tools: { name: string }[] = replies.find((r) => r.id === 2).result.tools;
    expect(tools.some((t) => t.name === "library_source_search")).toBe(true);
    expect(tools.some((t) => t.name === "library_bibliography_exportText")).toBe(true);
    for (const tool of tools) expect(tool.name).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
    expect(replies.find((r) => r.id === 3).result.structuredContent.result[0]).toMatchObject({ id: "c1", name: "Thesis" });
  });

  // KEY_CLI_SHOW=1 prints what people see on a terminal (through a pty), for review.
  it.skipIf(!process.env.KEY_CLI_SHOW)("shows terminal output", async () => {
    for (const args of [["status"], ["search", "sleep"], ["search", "sleep", "--passages"], ["actions", "library.collection"], ["describe", "library.collection.create"], ["collections"], ["tags"], ["db", "query", "Reading log"], ["add", "10.1000/fixture", "10.1000/unknown", "--tags", "sleep"], ["run", "library.nope"]]) {
      const shown = await onTerminal(args, { NO_COLOR: undefined, TERM: "xterm-256color" });
      process.stdout.write(`\n$ key ${args.join(" ")}\n${shown}`);
    }
  });

  it("logs out, revoking the client in Key", async () => {
    expect((await key(["logout", "--json"])).json()).toEqual({ forgotToken: true, revoked: true });
    expect((await key(["status", "--json"])).code).toBe(4);
  });
});
