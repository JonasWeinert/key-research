import { expect, it } from "vitest";
import { itemSearch, targetRef, type LinkTarget } from "./item-links";
import type { Invoke } from "./library-api";

it("keeps the database name and row anchor supplied by the host in the link picker", async () => {
  const row: LinkTarget = { kind: "record", id: "db", anchor: "row:one", title: "A task", detail: "Projects", updatedAt: 0 };
  const invoke: Invoke = async <T>() => [row] as T;
  expect(await itemSearch(invoke, "workspace")("task")).toEqual([expect.objectContaining({ id: "db", itemKind: "record", anchor: "row:one", title: "A task", detail: "Projects" })]);
  expect(targetRef({ ...row, anchor: undefined, detail: undefined }).detail).toBe("Page");
  expect(targetRef({ kind: "source", id: "s", title: "Paper", detail: "pdf", updatedAt: 0 }).detail).toBe("pdf");
  expect(targetRef({ kind: "source", id: "s", anchor: "highlight:h", title: "Paper", context: "Passage", page: 2, updatedAt: 0 }).detail).toBe("Passage · p. 3");
});
