// @vitest-environment jsdom
// Item 15: a search hit's source details on the typed catalogue (moved here from the canvas
// package's tests, where it sat beside the canvas surfaces). With B1_LEGACY unset the migrated
// legacy commands are rejected, so a passing run cannot hide a legacy fallback.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import SearchSourceMetadata from "../ui/SearchSourceMetadata";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { TEST_WINDOW_ID } from "../../../apps/key-office/apps/key/src/renderer/test-action-host";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const strict = !process.env.B1_LEGACY;
// Fixture adapter only: production routes come from the Rust catalogue.
const routes: Record<string, string> = { "library.source.details": "library_metadata_details", "library.document.list": "semantic_library_page" };
let root: Root, container: HTMLDivElement;
type Call = { command: string; args: Record<string, unknown>; workspace?: string };
function host(replies: Record<string, unknown>) {
  const calls: Call[] = [];
  const answer = async <T,>(command: string, args: Record<string, unknown> = {}, workspace?: string): Promise<T> => {
    calls.push({ command, args: structuredClone(args), workspace });
    return structuredClone(command in replies ? replies[command] : null) as T;
  };
  const invoke: Invoke = (command, args, workspace) => {
    if (strict && Object.values(routes).includes(command)) throw Error(`Legacy surface call ${command}`);
    return answer(command, args, workspace);
  };
  const action = vi.fn(<T,>(name: string, params: Record<string, unknown>) => {
    const { workspaceId, ...args } = params;
    if (!routes[name]) throw Error(`Unexpected action ${name}`);
    return answer<T>(routes[name], args, workspaceId as string);
  });
  (window as unknown as { key: unknown }).key = { invoke, action, actionWindowId: () => TEST_WINDOW_ID, on: () => () => {} };
  return { of: (command: string) => calls.filter((call) => call.command === command).map(({ args, workspace }) => ({ args, workspace })) };
}
const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); }); };
beforeEach(() => {
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

it("a search hit's details read the source's tags, collections and properties by hash", async () => {
  const fixture = host({ semantic_library_page: { documents: [{ documentHash: "h1", title: "Hit", authors: [], year: 2020 }] }, library_metadata_details: { tags: ["sleep"], collections: ["Reading"], properties: { Status: "Read" } } });
  await act(async () => root.render(<SearchSourceMetadata workspaceId="canvas-workspace" hit={{ documentHash: "h1", workspaceId: "other" } as never} onClose={() => {}} onEdit={() => {}} />));
  await flush();
  expect(fixture.of("library_metadata_details")).toEqual([{ args: { hash: "h1" }, workspace: "other" }]);
  expect(fixture.of("semantic_library_page")).toEqual([{ args: { documentHashes: ["h1"], offset: 0, limit: 1 }, workspace: "other" }]);
});
