// Review v2's typed calls (ui/review-v2.ts): every method sends a manifest action with its
// closed envelope (every key published, every required key present), and every `review.*`
// action in the manifest has a method, so the UI pass, API, MCP, CLI and agents see one surface.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { reviewV2 } from "../ui/review-v2";

type Spec = { name: string; params: { properties: Record<string, unknown>; required: string[] } };
const catalogue: Spec[] = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")).contributes.actions;
const specs = new Map(catalogue.map((spec) => [spec.name, spec]));
let sent: string[];

beforeEach(() => {
  sent = [];
  const action = vi.fn(async (name: string, params: Record<string, unknown>) => {
    const spec = specs.get(name);
    if (!spec) throw Error(`No manifest action ${name}`);
    for (const key of Object.keys(params)) if (params[key] !== undefined) expect(spec.params.properties, `${name}.${key}`).toHaveProperty(key);
    for (const key of spec.params.required) expect(params, `${name} needs ${key}`).toHaveProperty(key);
    expect(params.workspaceId).toBe("w1");
    sent.push(name);
    return {};
  });
  (globalThis as { window?: unknown }).window = { key: { action } };
});
afterEach(() => { delete (globalThis as { window?: unknown }).window; });

it("covers every review action with its closed envelope", async () => {
  const api = reviewV2("w1");
  for (const [method, fn] of Object.entries(api)) {
    // Methods that spread an options object take one; the rest get a distinct string per parameter.
    const special: Record<string, unknown[]> = { create: ["Sleep", { ownerName: "Ada" }], update: ["r1", { title: "Sleep" }], decide: ["r1", "row", "ann", "tiab", "in"], resolve: ["r1", "row", "lead", "ft", "out", "design"] };
    const args = special[method] ?? Array.from({ length: (fn as (...a: unknown[]) => unknown).length }, (_, i) => `${method}-${i}`);
    await (fn as (...a: unknown[]) => Promise<unknown>)(...args);
  }
  expect(new Set(sent)).toEqual(new Set(catalogue.map((spec) => spec.name)));
  expect(catalogue.every((spec) => spec.name.startsWith("review."))).toBe(true);
});
