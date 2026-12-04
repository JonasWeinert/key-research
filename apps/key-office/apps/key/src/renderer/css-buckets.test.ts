import postcss from "postcss";
import { describe, expect, it } from "vitest";
import { cssBuckets, expandSelector, specificity } from "../../css-buckets-plugin";

describe("css buckets", () => {
  it("writes a last-part :is() out, each entry as heavy as the whole", () => {
    expect(expandSelector(":root :is(.a, .b button)")).toEqual([":root .a:not(kx-sp)", ":root .b button"]);
    expect(expandSelector(":is(.a, .b)[data-danger]:not(:hover)")).toEqual([".a[data-danger]:not(:hover)", ".b[data-danger]:not(:hover)"]);
    expect(expandSelector(".x :is(.a, .b.c)::before")).toEqual([".x .a:not(.kx-sp)::before", ".x .b.c::before"]);
    expect(expandSelector(":is(.a, #b.c)")).toEqual([".a:not(#kx-sp)", "#b.c"]);
    for (const s of [":root :is(.a, .b button)", ".x :is(.a, .b.c)::before", ":is(.a, #b.c)"])
      for (const out of expandSelector(s)) expect(specificity(out)).toEqual(specificity(s));
  });

  it("leaves what it can't show to be the same", () => {
    // Combinators inside the list after something other than :root.
    expect(expandSelector(".x :is(.a .b, .c)")).toEqual([".x :is(.a .b, .c)"]);
    // The last part already files under a class.
    expect(expandSelector(".y:is(.a, .b)")).toEqual([".y:is(.a, .b)"]);
    // An entry heavier in one place than the heaviest entry.
    expect(expandSelector(":is(#a, .b.c.d)")).toEqual([":is(#a, .b.c.d)"]);
    // The root itself could be the entry's first part.
    expect(expandSelector(":root :is(html .a, .b)")).toEqual([":root :is(html .a, .b)"]);
    expect(expandSelector(":where(.a, .b)")).toEqual([":where(.a, .b)"]);
  });

  it("rewrites rules in a stylesheet and leaves keyframes alone", async () => {
    const out = await postcss([cssBuckets()]).process(":root :is(\n  .a,\n  .b > i\n) { color: red }\n@keyframes k { from { opacity: 0 } }", { from: undefined });
    expect(out.css).toContain(":root .a:not(kx-sp)");
    expect(out.css).toContain(":root .b > i");
    expect(out.css).toContain("from { opacity: 0 }");
  });
});
