// @vitest-environment jsdom
// F10: the accessibility kit: keys move where they should, announcements reach the live regions,
// a focus scope keeps and gives back focus, virtual rows carry their positions, and the name
// check finds a control without a name.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { announce, FocusScope, LiveRegions, rovingNext, typeahead, useRovingTabIndex, virtualA11y } from "./index";
import { unnamedControls } from "./names";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
  vi.useRealTimers();
});
function mount(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(node));
  return host;
}

describe("the accessibility kit", () => {
  it("moves along arrows, Home and End, wrapping and skipping disabled items", () => {
    expect(rovingNext("ArrowDown", 2, 3)).toBe(0);
    expect(rovingNext("ArrowDown", 2, 3, { loop: false })).toBeUndefined();
    expect(rovingNext("ArrowRight", 0, 3)).toBeUndefined();
    expect(rovingNext("ArrowRight", 0, 3, { orientation: "horizontal", rtl: true })).toBe(2);
    expect(rovingNext("End", 0, 4, { disabled: (i) => i === 3 })).toBe(2);
    expect(rovingNext("Home", 3, 4)).toBe(0);
    expect(rovingNext("Enter", 0, 4)).toBeUndefined();
    expect(typeahead(["Alpha", "Beta", "Bravo"], "b", 2)).toBe(2);
    expect(typeahead(["Alpha", "Beta", "Bravo"], "br", 0)).toBe(2);
    expect(virtualA11y(4, 100)).toEqual({ "aria-setsize": 100, "aria-posinset": 5 });
    expect(virtualA11y(4, 100, "grid", true)).toEqual({ "aria-rowindex": 6 });
  });

  it("speaks through one polite and one assertive region", () => {
    vi.useFakeTimers();
    mount(<LiveRegions />);
    announce("3 sources added");
    announce("Could not save", { assertive: true });
    act(() => void vi.advanceTimersByTime(50));
    expect(document.querySelector('[aria-live="polite"]')?.textContent).toBe("3 sources added");
    expect(document.querySelector('[aria-live="assertive"]')?.textContent).toBe("Could not save");
    expect(document.querySelectorAll("[aria-live]")).toHaveLength(2);
  });

  it("keeps Tab inside a focus scope and gives focus back when it goes", () => {
    const outside = document.createElement("button");
    outside.textContent = "Open";
    document.body.append(outside);
    outside.focus();
    const host = mount(
      <FocusScope>
        <button>First</button>
        <button>Last</button>
      </FocusScope>,
    );
    const [first, last] = host.querySelectorAll("button");
    expect(document.activeElement).toBe(first);
    last!.focus();
    act(() => void last!.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true })));
    expect(document.activeElement).toBe(first);
    act(() => root!.unmount());
    root = undefined;
    expect(document.activeElement).toBe(outside);
  });

  it("gives a toolbar one tab stop and moves focus with the arrows", () => {
    function Bar() {
      const { getItemProps } = useRovingTabIndex(3, { orientation: "horizontal" });
      return (
        <div role="toolbar" aria-label="Format">
          {["Bold", "Italic", "Underline"].map((label, i) => (
            <button key={label} {...getItemProps(i)}>
              {label}
            </button>
          ))}
        </div>
      );
    }
    const host = mount(<Bar />);
    const buttons = [...host.querySelectorAll("button")];
    expect(buttons.map((b) => b.tabIndex)).toEqual([0, -1, -1]);
    buttons[0]!.focus();
    act(() => void buttons[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
    expect(document.activeElement).toBe(buttons[1]);
    expect(buttons.map((b) => b.tabIndex)).toEqual([-1, 0, -1]);
  });

  it("finds controls without a name", () => {
    const host = mount(
      <div>
        <button aria-label="Close" />
        <button>Save</button>
        <label>
          Title <input />
        </label>
        <button />
        <input />
        <div role="button" title="More" />
        <button hidden />
      </div>,
    );
    expect(unnamedControls(host)).toEqual(["<button></button>", "<input>"]);
  });
});
