// @vitest-environment jsdom
// Database search's calls (ui/db-search-api.ts): every one is a typed `literature.*` action with
// the workspace named, never a raw host command; and what a database record brings to the
// library and the Inbox.
import { beforeEach, expect, it, vi } from "vitest";
import { cleanCandidate } from "../../../apps/key-office/apps/key/src/renderer/source-move";
import { dbSearchApi, inboxStates, recordCandidate, type DbRecord } from "../ui/db-search-api";

const ws = "w-literature";
let actions: { name: string; params: Record<string, unknown> }[] = [];
const invoke = vi.fn(async (command: string) => {
  throw Error(`raw host call ${command}`);
});
beforeEach(() => {
  actions = [];
  invoke.mockClear();
  (window as unknown as { key: unknown }).key = {
    on: () => () => {},
    action: async (name: string, params: Record<string, unknown>) => {
      actions.push({ name, params: structuredClone(params) });
      if (name === "literature.connector.list") return [{ id: "pubmed", name: "PubMed" }];
      if (name === "literature.query.format") return { text: "sleep" };
      if (name === "library.inbox.state") return (params.works as unknown[]).map(() => ({ state: "inbox", itemId: "i1" }));
      return { runId: "r1" };
    },
  };
});

it("runs every call as the plugin's typed action in the named workspace", async () => {
  const api = await dbSearchApi(invoke as never, ws);
  expect(api.isMock).toBe(false);
  const query = { expr: { type: "group", id: "g", op: "and", items: [] }, filters: {} } as never;
  await api.connectors();
  await api.start({ query, connectors: ["pubmed"], overrides: {}, label: "Sleep" });
  await api.results("r1", { dedupe: true, offset: 0, limit: 50 });
  await api.addToLibrary("r1", ["k"], { tag: "Sleep" });
  expect(await api.formatTree(query)).toBe("sleep");
  await api.save({ name: "Sleep", query, connectors: ["pubmed"] });
  await api.checkUpdates();
  expect(invoke).not.toHaveBeenCalled();
  expect(actions.map((a) => a.name)).toEqual([
    "literature.connector.list", "literature.connector.list", "literature.search.start", "literature.result.list",
    "literature.result.add", "literature.query.format", "literature.saved.save", "literature.connector.check",
  ]);
  expect(actions.every((a) => a.params.workspaceId === ws)).toBe(true);
  // Absent parameters are left out (the manifest's schemas are closed).
  expect(actions.find((a) => a.name === "literature.result.add")!.params).toEqual({ workspaceId: ws, runId: "r1", keys: ["k"], tag: "Sleep" });
});

it("asks the Inbox about a database search's records", async () => {
  const records = [{ key: "r", title: "R", inLibrary: "s9" }] as never[];
  expect(await inboxStates(ws, records)).toEqual([{ state: "inbox", itemId: "i1" }]);
  expect(actions).toEqual([{ name: "library.inbox.state", params: { workspaceId: ws, works: records } }]);
});

it("keeps what a database record knows beyond a search result", () => {
  const record = { key: "k", provider: "econbiz", providerId: "1", title: "Paper", authors: ["A B"], date: "2020-05", publisher: "P", language: "de", keywords: ["x"], foundBy: ["econbiz"], provenance: [], duplicates: 0, ids: {} } as unknown as DbRecord;
  const c = cleanCandidate(recordCandidate(record));
  expect(c).toMatchObject({ date: "2020-05", publisher: "P", language: "de", keywords: ["x"], work: { title: "Paper", provider: "econbiz" } });
  expect((c.work as Record<string, unknown>).foundBy).toBeUndefined();
});
