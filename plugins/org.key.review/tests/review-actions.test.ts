// Item 15: every bound review call (reviewApi, links, certainty, conduct, reporting, synthesis
// and the workspace-wide helpers) sends the same host command and arguments before and after
// moving onto the typed catalogue. B1_LEGACY=1 records the legacy path into the committed
// file snapshot; the default run rejects every migrated legacy command and must match it.
// The typed run also checks each call against the Rust catalogue's closed input schema.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { reviewApi, listReviews, createReview, importReviewFile } from "../ui/review-api";
import { linkApi } from "../ui/review-link-sync";
import { certaintyApi } from "../ui/review-certainty-api";
import { conductApi } from "../ui/review-conduct-api";
import { reportingApi } from "../ui/review-reporting-api";
import { synthesisApi } from "../ui/review-synthesis-api";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";

const strict = !process.env.B1_LEGACY;
type Spec = { name: string; params: { properties: Record<string, unknown>; required: string[] } };
// The package's manifest is the one source of its typed actions' specs.
const catalogue: Spec[] = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")).contributes.actions;
const specs = new Map(catalogue.map(spec => [spec.name, spec]));
// Test-only inverse of the Rust naming (review_fulltext_to_library ↔ library.review.fulltextToLibrary).
const command = (action: string) => `review_${action.slice("library.review.".length).replace(/[A-Z]/g, c => `_${c.toLowerCase()}`)}`;
/** None left: AI suggestions and a full text's bytes are typed actions too (run by main's half). */
const legacyOnly = new Set<string>();
const ws = "review-workspace";
let calls: unknown[][];
const invoke: Invoke = async <T,>(name: string, args: Record<string, unknown> = {}, workspace?: string) => {
  if (strict && name.startsWith("review_") && !legacyOnly.has(name)) throw Error(`Legacy review call ${name}`);
  calls.push([name, JSON.parse(JSON.stringify(args)), workspace]);
  return {} as T;
};
beforeEach(() => {
  calls = [];
  const action = vi.fn(async (name: string, params: Record<string, unknown>) => {
    const spec = specs.get(name);
    if (!spec) throw Error(`No catalogue action ${name}`);
    const { workspaceId, ...args } = JSON.parse(JSON.stringify(params)) as Record<string, unknown>;
    // The closed envelope: every key published, every required key present.
    for (const key of Object.keys(params)) if (params[key] !== undefined) expect(spec.params.properties, `${name}.${key}`).toHaveProperty(key);
    for (const key of spec.params.required) expect(params, `${name} needs ${key}`).toHaveProperty(key);
    calls.push([command(name), args, workspaceId]);
    return {};
  });
  (globalThis as { window?: unknown }).window = { key: { invoke, action } };
});
afterEach(() => { delete (globalThis as { window?: unknown }).window; });

// Realistic arguments for the methods that spread objects into their calls; others get one
// distinct string per parameter (their defaults apply where they have them).
const special: Record<string, unknown[]> = {
  fulltext: ["rec", { status: "retrieved", sourceId: null }, "actor"],
  extract: ["rec", "form", "field", 3, { quote: "q", page: 2, sourceId: null, final: true }, "actor"],
  importLibrary: [{ ids: ["s1"] }, { name: "Batch" }, "actor"],
  importDbRun: ["run", { name: "Batch" }, "actor", ["k1"], { searchId: "search", onlyNew: true }],
  answer: ["study", "result", "domain", null, "low", "actor", { reason: "why" }],
  agreement: ["ta"],
  contacts: [],
  recordOrigin: [["rec"], { group: "database", name: "PubMed" }, "actor"],
  selectionTargets: ["text", [], {}],
  plots: ["tool", null],
  bundle: ["viewer", {}, null, false],
};
async function sweep(label: string, api: Record<string, unknown>) {
  for (const [method, fn] of Object.entries(api)) {
    if (typeof fn !== "function") continue;
    const args = special[method] ?? Array.from({ length: fn.length }, (_, i) => `${method}-${i}`);
    calls.push([`${label}.${method}`]);
    await (fn as (...a: unknown[]) => Promise<unknown>)(...args).catch(error => calls.push(["error", String(error)]));
  }
}

it("every bound review call keeps its host command and arguments", async () => {
  await sweep("review", reviewApi(invoke, ws, "r1"));
  await sweep("links", linkApi(invoke, ws, "r1"));
  await sweep("certainty", certaintyApi(invoke, ws, "r1"));
  await sweep("conduct", conductApi(invoke, ws, "r1"));
  await sweep("reporting", reportingApi(invoke, ws, "r1"));
  await sweep("synthesis", synthesisApi(invoke, ws, "r1"));
  await listReviews(invoke, ws);
  await createReview(invoke, ws, "Sleep", "Ada");
  await createReview(invoke, ws, "Sleep", "Ada", "template text");
  await importReviewFile(invoke, ws, "file text");
  expect(calls.filter(call => call[0] === "error")).toEqual([]);
  await expect(JSON.stringify(calls, null, 1)).toMatchFileSnapshot("./__snapshots__/review-actions.calls.json");
});
