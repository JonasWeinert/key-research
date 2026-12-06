import { expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { CollectionPicker, filterCollections, treeOrder } from "../ui/collection-picker";
import type { Collection } from "../../../apps/key-office/apps/key/src/renderer/library-api";

const c = (id: string, name: string, parentId: string | null = null, position = 0) => ({ id, name, parentId, position }) as Collection;
const collections = [c("a", "Theory"), c("b", "Methods", null, 1), c("b1", "Survey methods", "b"), c("b2", "Interviews", "b", 1)];

// S4: one picker with a search box for every "which collection" question.
it("searches collections by every word, in tree order", () => {
  const rows = treeOrder(collections);
  expect(rows.map((r) => r.c.id)).toEqual(["a", "b", "b1", "b2"]);
  expect(filterCollections(rows, "meth").map((r) => r.c.id)).toEqual(["b", "b1"]);
  expect(filterCollections(rows, "survey METH").map((r) => r.c.id)).toEqual(["b1"]);
  expect(filterCollections(rows, "  ")).toHaveLength(4);
});

it("draws a search box, leaves out excluded collections and offers no collection when asked", () => {
  const html = renderToStaticMarkup(<CollectionPicker collections={collections} selected={[]} exclude={["a"]} none="The library only" onToggle={() => {}} />);
  expect(html).toContain('aria-label="Find a collection"');
  expect(html).not.toContain("Theory");
  expect(html).toContain("The library only");
  expect(html).toContain('aria-selected="true"');
});
