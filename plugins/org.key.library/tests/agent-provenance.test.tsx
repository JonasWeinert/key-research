// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const calls: [string, Record<string, unknown>][] = [];
const NOW = Date.parse("2026-12-05T12:00:00Z");
const PROVENANCE = {
  fields: { doi: { actor: "agent:s1", seq: 7, at: NOW - 120_000 } },
  tags: { "peer effects": { actor: "agent:s1", seq: 7, at: NOW - 120_000 } },
  changes: [{ actor: "agent:s1", seqs: [8, 7], at: NOW - 60_000 }, { actor: "agent:s2", seqs: [3], at: NOW - 600_000 }],
};
vi.mock("../../../apps/key-office/apps/key/src/renderer/actions-library", () => ({
  libraryAction: vi.fn(async (name: string, params: Record<string, unknown>) => {
    calls.push([name, params]);
    if (name === "library.source.provenance") return PROVENANCE;
    return null;
  }),
}));
vi.mock("../../../apps/key-office/apps/key/src/renderer/library-api", () => ({
  bridge: () => ({
    on: () => () => {},
    action: async (name: string) => (name === "agent.threads" ? [{ title: "Peer effects review", actors: ["agent:s1"] }, { title: "Other" }] : null),
  }),
}));

const { AgentLeaf, AgentProvenance, ProvenanceLines, useAgentProvenance, useFieldMark, useTagMark } = await import("../ui/agent-provenance");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root, container: HTMLDivElement;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  calls.length = 0;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
});
const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(50)));

function Values() {
  const doi = useFieldMark("doi");
  const year = useFieldMark("year", "date");
  return (
    <>
      <span data-field="doi">10.1/x<AgentLeaf mark={doi} /></span>
      <span data-field="year">2001<AgentLeaf mark={year} /></span>
      <span data-tag="peer effects">peer effects<AgentLeaf mark={useTagMark("peer effects")} /></span>
      <span data-tag="to read">to read<AgentLeaf mark={useTagMark("to read")} /></span>
    </>
  );
}
function Facts() {
  const { provenance, titles, reload } = useAgentProvenance("w1", "src", 1);
  return (
    <AgentProvenance.Provider value={{ provenance, titles }}>
      <Values />
      <ProvenanceLines workspaceId="w1" onUndone={reload} />
    </AgentProvenance.Provider>
  );
}

it("marks agent-made values with the thread and time, and undoes a thread's changes to the source", async () => {
  await act(async () => root.render(<Facts />));
  await settle();
  const leaf = (selector: string) => container.querySelector(`${selector} .kx-agent-leaf`);
  expect(leaf('[data-field="doi"]')?.getAttribute("title")).toBe("Added by the agent · Peer effects review · 2 minutes ago");
  expect(leaf('[data-tag="peer effects"]')).not.toBeNull();
  expect(leaf('[data-field="year"]')).toBeNull();
  expect(leaf('[data-tag="to read"]')).toBeNull();
  const lines = [...container.querySelectorAll(".kx-agent-provenance-line")].map((l) => l.textContent);
  expect(lines).toEqual(["2 changes by the agent in Peer effects review · 1 minute agoUndo", "1 change by the agent in an agent thread · 10 minutes agoUndo"]);
  calls.length = 0;
  await act(async () => (container.querySelector(".kx-agent-provenance-undo") as HTMLButtonElement).click());
  await settle();
  expect(calls.filter(([name]) => name === "history.undoEntry").map(([, p]) => p.seq)).toEqual([8, 7]);
  expect(calls.some(([name]) => name === "library.source.provenance")).toBe(true);
});
