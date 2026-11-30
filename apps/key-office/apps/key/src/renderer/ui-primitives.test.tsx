// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { FieldRow, List, ListRow, SectionHeader, Toolbar } from "@key/design-system";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// The design system is compiled with the classic JSX runtime under vitest.
(globalThis as { React?: typeof React }).React = React;

let root: Root | null = null;
let host: HTMLElement | null = null;
function render(node: React.ReactNode) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(node));
  return host;
}
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

describe("layout primitives", () => {
  it("renders a list of rows with selection, two-line detail and trailing meta as data attributes", () => {
    const el = render(
      <List as="ul" separators aria-label="Sources">
        <ListRow as="li" leading={<svg />} trailing="Yesterday" detail="Rivera & Chen · 2024" selected>Memory, sleep and learning</ListRow>
        <ListRow as="li">Methods for everyday research</ListRow>
      </List>,
    );
    const list = el.querySelector("ul.kui-list")!;
    expect(list.getAttribute("data-separators")).toBe("true");
    expect(list.getAttribute("data-density")).toBe("default");
    const [first, second] = [...list.querySelectorAll("li.kui-row")];
    expect(first.getAttribute("data-selected")).toBe("true");
    expect(first.getAttribute("data-double")).toBe("true");
    expect(first.querySelector(".kui-row-title")!.textContent).toBe("Memory, sleep and learning");
    expect(first.querySelector(".kui-row-detail")!.textContent).toBe("Rivera & Chen · 2024");
    expect(first.querySelector(".kui-row-trailing")!.textContent).toBe("Yesterday");
    expect(second.hasAttribute("data-selected")).toBe(false);
    expect(second.querySelector(".kui-row-leading, .kui-row-detail, .kui-row-trailing")).toBeNull();
  });

  it("renders a section header with its count and actions", () => {
    const el = render(<SectionHeader title="Highlights" count={3} actions={<button>Add</button>} />);
    expect(el.querySelector(".kui-section-header h3")!.textContent).toBe("Highlights3");
    expect(el.querySelector(".kui-section-count")!.textContent).toBe("3");
    expect(el.querySelector(".kui-section-actions button")!.textContent).toBe("Add");
  });

  it("renders a toolbar with leading, main and trailing groups", () => {
    const el = render(<Toolbar aria-label="Library" leading={<b>Title</b>} trailing={<button>Add</button>}><input /></Toolbar>);
    const bar = el.querySelector("[role=toolbar].kui-toolbar")!;
    expect(bar.getAttribute("aria-label")).toBe("Library");
    expect([...bar.children].map((group) => group.className)).toEqual(["kui-toolbar-group", "kui-toolbar-group kui-toolbar-main", "kui-toolbar-group kui-toolbar-trailing"]);
  });

  it("renders a field row whose label points at its control", () => {
    const el = render(<FieldRow label="When Key opens" hint="Applies to this Mac" htmlFor="startup"><select id="startup" /></FieldRow>);
    expect(el.querySelector(".kui-field-row-label label")!.getAttribute("for")).toBe("startup");
    expect(el.querySelector(".kui-field-row-label small")!.textContent).toBe("Applies to this Mac");
    expect(el.querySelector(".kui-field-row-control select#startup")).not.toBeNull();
  });
});
