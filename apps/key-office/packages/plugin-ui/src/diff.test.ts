import { describe, expect, it } from "vitest";
import { applyPatches, diffTree } from "./diff";
import type { Node } from "./kit";

const row = (key: string, title: string): Node => ({ component: "ListRow", key, props: { title } });
describe("diff", () => {
  it("round-trips every change through patches", () => {
    const a: Node = { component: "Section", props: { title: "A", footer: "f" }, children: [{ component: "List", children: [row("1", "One"), row("2", "Two")] }], slots: { accessory: [{ component: "Badge", props: { text: "1" } }] } };
    const variants: Node[] = [
      { ...a, props: { title: "B" } },
      { ...a, children: [{ component: "List", children: [row("1", "One!"), row("2", "Two")] }] },
      { ...a, children: [{ component: "List", children: [row("2", "Two")] }] },
      { ...a, slots: { accessory: [{ component: "Badge", props: { text: "2" } }] } },
      { ...a, slots: {} },
      { component: "Stack" },
    ];
    for (const b of variants) expect(applyPatches(a, diffTree(a, b))).toEqual(JSON.parse(JSON.stringify(b)));
    expect(diffTree(a, structuredClone(a))).toEqual([]);
  });
  it("rejects patches whose path does not exist", () => {
    expect(() => applyPatches({ component: "Stack" }, [{ op: "props", path: [3], set: {}, unset: [] }])).toThrow(/out of range/);
    expect(() => applyPatches({ component: "Stack" }, [{ op: "props", path: [["__proto__", 0]], set: {}, unset: [] }])).toThrow();
  });
});
