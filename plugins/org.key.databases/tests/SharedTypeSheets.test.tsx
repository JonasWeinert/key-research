// @vitest-environment jsdom
// B3's editors: Shared Types… saves a type with keys made from the field names, and a
// database's Shared Type… adopts one with each field mapped to a column (a new one when asked),
// in one apply.
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DatabaseColumn, DatabaseSharedType } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import { adoptionOps, fieldKey, mappingProblem, NEW_COLUMN, suggestMapping, typeProblem } from "../ui/shared-type-model";

const calls = vi.hoisted(() => ({ saveType: vi.fn(), deleteType: vi.fn(), types: vi.fn() }));
vi.mock("../../../apps/key-office/apps/key/src/renderer/database-client", async (original) => ({
  ...(await original<object>()),
  databaseCommands: () => calls,
}));
vi.mock("../../../apps/key-office/apps/key/src/renderer/GlobalDrawer", () => ({ GlobalDrawer: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
import { AdoptTypeSheet, SharedTypesSheet } from "../ui/SharedTypeSheets";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div");
document.body.appendChild(host);
const root = createRoot(host);
afterEach(async () => {
  await act(async () => root.render(null));
  vi.clearAllMocks();
});

const paper: DatabaseSharedType = { id: "t1", name: "Paper", revision: 3, fields: [{ key: "year", name: "Year", type: "number" }, { key: "venue", name: "Venue", type: "text" }, { key: "read", name: "Read", type: "checkbox" }] };
const columns: DatabaseColumn[] = [
  { id: "c_title", name: "Name", type: "title", config: {} },
  { id: "c_year", name: "year", type: "number", config: {} },
  { id: "c_pages", name: "Pages", type: "number", config: {} },
  { id: "c_where", name: "Where", type: "text", config: {} },
];
const setValue = (el: HTMLInputElement | HTMLSelectElement, value: string) => {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
};
const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === text)!;

describe("shared type model", () => {
  it("makes unique keys from names and never title", () => {
    expect(fieldKey("Publication year", [])).toBe("publication_year");
    expect(fieldKey("Year", ["year"])).toBe("year_2");
    expect(fieldKey("Title", [])).toBe("title_field");
    expect(fieldKey("Été", [])).toBe("ete");
  });
  it("says what stops a type from saving", () => {
    expect(typeProblem({ name: " ", fields: [] })).toBe("A type needs a name");
    expect(typeProblem({ name: "P", fields: [{ key: "a", name: "A", type: "formula" }] })).toBe("A field cannot be of type formula");
    expect(typeProblem(paper)).toBeUndefined();
  });
  it("suggests the database's own mapping, then a column of the field's type and name", () => {
    expect(suggestMapping(paper, columns, null)).toEqual({ year: "c_year", venue: "", read: "" });
    expect(suggestMapping(paper, columns, { type: "t1", fields: { year: "c_pages", venue: "c_where" } })).toEqual({ year: "c_pages", venue: "c_where", read: "" });
    expect(mappingProblem({ ...paper, fields: [paper.fields[0], { key: "n", name: "Count", type: "number" }] }, { year: "c_year", n: "c_year" }, columns)).toBe("year holds both Year and Count");
  });
  it("adds new columns before adopting, in one apply", () => {
    expect(adoptionOps(paper, { year: "c_year", venue: NEW_COLUMN, read: "" }, () => "c_new")).toEqual([
      { type: "addColumn", column: { id: "c_new", name: "Venue", type: "text", config: {} } },
      { type: "adoptType", typeId: "t1", fields: { year: "c_year", venue: "c_new" } },
    ]);
    expect(adoptionOps(null, {})).toEqual([{ type: "adoptType", typeId: null, fields: {} }]);
  });
});

describe("the sheets", () => {
  it("saves a new type with keys from its field names", async () => {
    calls.types.mockResolvedValue([]);
    calls.saveType.mockResolvedValue({ ...paper, id: "t2", name: "Talk" });
    await act(async () => root.render(<SharedTypesSheet workspaceId="w" onClose={() => {}} />));
    expect(host.textContent).toContain("No shared types yet.");
    await act(async () => button("New Type").click());
    await act(async () => setValue(host.querySelector<HTMLInputElement>('[aria-label="Type name"]')!, "Talk"));
    await act(async () => setValue(host.querySelector<HTMLInputElement>('[aria-label="New field"]')!, "Given on"));
    await act(async () => button("Add Field").click());
    await act(async () => setValue(host.querySelector<HTMLSelectElement>('[aria-label="Given on type"]')!, "date"));
    await act(async () => host.querySelector("form")!.requestSubmit());
    expect(calls.saveType).toHaveBeenCalledWith({ name: "Talk", fields: [{ key: "given_on", name: "Given on", type: "date" }] }, undefined);
  });

  it("adopts a type with each field's column, a new one for Venue", async () => {
    calls.types.mockResolvedValue([paper]);
    const apply = vi.fn(async (_ops: unknown[]) => undefined);
    await act(async () => root.render(<AdoptTypeSheet workspaceId="w" databaseTitle="Reading" columns={columns} adopts={null} onApply={apply} onClose={() => {}} />));
    await act(async () => setValue(host.querySelector<HTMLSelectElement>('[aria-label="Adopts"]')!, "t1"));
    expect(host.querySelector<HTMLSelectElement>('[aria-label="Column for Year"]')!.value).toBe("c_year");
    // Only columns of the field's type are offered.
    expect([...host.querySelector<HTMLSelectElement>('[aria-label="Column for Venue"]')!.options].map((o) => o.value)).toEqual(["", "c_where", NEW_COLUMN]);
    await act(async () => setValue(host.querySelector<HTMLSelectElement>('[aria-label="Column for Venue"]')!, NEW_COLUMN));
    await act(async () => host.querySelector("form")!.requestSubmit());
    const ops = apply.mock.calls[0][0] as { type: string }[];
    expect(ops.map((op) => op.type)).toEqual(["addColumn", "adoptType"]);
    expect(ops[1]).toMatchObject({ typeId: "t1", fields: { year: "c_year" } });
  });
});
