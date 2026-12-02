import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { TableContents } from "../ui/DelimitedTable";
it("renders quoted field text safely and labels bounded previews", () => {
  const html = renderToStaticMarkup(<TableContents table={{ rows: [["<script>", "two\nlines"], ["short"]], columns: 2, truncated: true }} />);
  expect(html).toContain("&lt;script&gt;"); expect(html).toContain("two\nlines"); expect(html).toContain("4,096"); expect(html).toContain('scope="row"'); expect(html).not.toContain("<script>");
});
