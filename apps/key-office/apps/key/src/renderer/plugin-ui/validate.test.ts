import { describe, expect, it } from "vitest";
import { validateTree } from "./validate";

describe("plugin tree validation", () => {
  it("accepts kit trees with slots, handlers and actions", () => {
    expect(validateTree({
      component: "Section", props: { title: "Reading time" },
      children: [
        { component: "Text", props: { text: "12 min", style: "title" } },
        { component: "Segmented", props: { value: "read", options: [{ value: "read", label: "Read" }], onChange: { $handler: "4.onChange" } } },
        { component: "Button", props: { title: "Tag", icon: "tag", action: { name: "library.source.tag", params: { ids: ["a"] } } } },
        { component: "List", props: { selection: ["a"] }, children: [{ component: "ListRow", key: "a", props: { title: "A", icon: "doc" }, slots: { trailing: [{ component: "Badge", props: { text: "1" } }] } }] },
      ],
      slots: { accessory: [{ component: "Badge", props: { text: "Long read", tone: "warning" } }] },
    })).toBeNull();
    expect(validateTree(null)).toBeNull();
  });

  it.each([
    ["an unknown component", { component: "div" }, /unknown component div/],
    ["raw HTML in a string prop is just text, but an unknown prop fails", { component: "Text", props: { html: "<b>x</b>" } }, /no prop html/],
    ["a style prop", { component: "Button", props: { title: "x", style: "color:red" } }, /no prop style/],
    ["a handler that is code", { component: "Button", props: { onPress: "alert(1)" } }, /invalid value/],
    ["a handler with extra fields", { component: "Button", props: { onPress: { $handler: "h", run: "x" } } }, /invalid value/],
    ["a wrong value type", { component: "Text", props: { text: 3 } }, /invalid value/],
    ["an enum outside its values", { component: "Badge", props: { text: "x", tone: "hotpink" } }, /invalid value/],
    ["an unknown icon", { component: "Icon", props: { name: "skull-and-bones" } }, /unknown icon/],
    ["children on a leaf", { component: "Text", props: { text: "x" }, children: [{ component: "Text" }] }, /takes no children/],
    ["an unknown slot", { component: "ListRow", props: { title: "x" }, slots: { leading: [] } }, /no slot leading/],
    ["an unknown node field", { component: "Text", dangerouslySetInnerHTML: { __html: "x" } }, /unknown field/],
    ["a bad child deep down", { component: "Stack", children: [{ component: "Stack", children: [{ component: "iframe" }] }] }, /unknown component iframe/],
    ["a prototype key", JSON.parse('{"component":"Text","props":{"__proto__":{"x":1}}}'), /no prop __proto__/],
    ["an action with code", { component: "Button", props: { action: { name: "x", params: {}, then: "eval" } } }, /invalid value/],
  ])("refuses %s", (_name, tree, message) => {
    expect(validateTree(tree)).toMatch(message);
  });

  it("refuses trees too big or too deep", () => {
    expect(validateTree({ component: "Stack", children: Array.from({ length: 2100 }, () => ({ component: "Divider" })) })).toMatch(/too many children|nodes/);
    let deep: object = { component: "Divider" };
    for (let i = 0; i < 40; i++) deep = { component: "Stack", children: [deep] };
    expect(validateTree(deep)).toMatch(/deeper/);
    expect(validateTree({ component: "Text", props: { text: "x".repeat(30_000) } })).toMatch(/too long/);
  });
});
