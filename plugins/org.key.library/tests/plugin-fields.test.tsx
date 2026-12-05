// @vitest-environment jsdom
import { act, useMemo } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls: [string, Record<string, unknown>][] = [];
const COLUMNS = [
  { key: "org.example.replications#state", plugin: "org.example.replications", field: "state", label: "Replication", type: "select", options: ["replicated", "failed"] },
  { key: "org.example.score#score", plugin: "org.example.score", field: "score", label: "Score", type: "number", editable: true },
];
const VALUES: Record<string, Record<string, unknown>> = {
  s1: { "org.example.replications#state": "replicated", "org.example.score#score": 3 },
  s2: { "org.example.score#score": 7 },
};
vi.mock("../../../apps/key-office/apps/key/src/renderer/actions-library", () => ({
  libraryAction: vi.fn(async (name: string, params: Record<string, unknown>) => {
    calls.push([name, params]);
    if (name === "plugin.data.columns") return COLUMNS;
    if (name === "plugin.data.columnValues") {
      const ids = params.ids as string[], keys = params.keys as string[];
      return Object.fromEntries(ids.filter((id) => VALUES[id]).map((id) => [id, Object.fromEntries(keys.filter((k) => k in VALUES[id]).map((k) => [k, VALUES[id][k]]))]));
    }
    if (name === "plugin.data.field.set") return 2;
    return null;
  }),
}));
vi.mock("../../../apps/key-office/apps/key/src/renderer/contributions/plugin-manifests", () => ({ pluginManifests: [{ id: "org.example.score", name: "Scores" }] }));

const { PluginFieldsSection, PluginValues, pluginSortFields, shownPluginKeys, usePluginColumns, usePluginTableColumns, usePluginValueLoader } = await import("../ui/plugin-fields");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root, container: HTMLDivElement;
beforeEach(() => {
  vi.useFakeTimers();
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
const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(100)));

function Table({ onScreen }: { onScreen: string[] }) {
  const columns = usePluginColumns("w1");
  const store = useMemo(() => new PluginValues(), []);
  const table = usePluginTableColumns(columns, store);
  const keys = shownPluginKeys(columns, [{ id: "plugin:org.example.score#score", hidden: false }]);
  usePluginValueLoader(store, "w1", onScreen, keys);
  return (
    <table>
      <tbody>
        {["s1", "s2", "s3"].map((id) => (
          <tr key={id} data-id={id}>
            {table.map((c) => (
              <td key={c.id} data-column={c.id}>
                {c.render({ id } as never)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

describe("plugin fields in the library", () => {
  it("adds hidden, sortable columns and reads shown values for the rows on screen only, once", async () => {
    await act(async () => root.render(<Table onScreen={["s1", "s2"]} />));
    await settle();
    const reads = calls.filter(([n]) => n === "plugin.data.columnValues");
    expect(reads).toEqual([["plugin.data.columnValues", { workspaceId: "w1", ids: ["s1", "s2"], keys: ["org.example.score#score"] }]]);
    const cell = (id: string, key: string) => container.querySelector(`tr[data-id="${id}"] td[data-column="plugin:${key}"]`)!.textContent;
    expect(cell("s1", "org.example.score#score")).toBe("3");
    expect(cell("s2", "org.example.score#score")).toBe("7");
    expect(cell("s3", "org.example.score#score")).toBe("");
    // Hidden columns are not read.
    expect(cell("s1", "org.example.replications#state")).toBe("");
    expect(pluginSortFields(COLUMNS as never)).toEqual([
      ["plugin:org.example.replications#state", "Replication"],
      ["plugin:org.example.score#score", "Score"],
    ]);
    // Scrolling back over rows already read asks for nothing more.
    await act(async () => root.render(<Table onScreen={["s2", "s1"]} />));
    await settle();
    expect(calls.filter(([n]) => n === "plugin.data.columnValues")).toHaveLength(1);
  });

  it("lists each plugin's fields under its name in the inspector, editable only when declared", async () => {
    await act(async () => root.render(<PluginFieldsSection workspaceId="w1" sourceId="s1" />));
    await settle();
    const headings = [...container.querySelectorAll("h4")].map((h) => h.textContent);
    expect(headings).toEqual(["org.example.replications", "Scores"]);
    expect(container.querySelector("output")!.textContent).toBe("replicated");
    expect(container.querySelectorAll(".kui-field-row")).toHaveLength(2);
    const input = container.querySelector<HTMLInputElement>('input[aria-label="Score"]')!;
    expect(input.value).toBe("3");
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "5");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.focus();
      input.blur();
    });
    await settle();
    expect(calls.find(([n]) => n === "plugin.data.field.set")?.[1]).toEqual({ workspaceId: "w1", plugin: "org.example.score", item: { kind: "source", id: "s1" }, field: "score", data: 5, undoable: true });
  });
});
