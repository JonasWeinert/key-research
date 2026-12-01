// The pane-aware overflow primitives (@key/design-system/overflow): what does not fit stays one
// click away. jsdom has no layout, so a row lays its children out from their `data-w` widths.
// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { ChipRow, OverflowItem, OverflowTabs, OverflowToolbar, paneTier } from "@key/design-system/overflow";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const settle = () => new Promise((r) => setTimeout(r, 0));
afterEach(() => (document.body.innerHTML = ""));

/** Width of an element as laid out in its row: hidden things take none, an icon-only item its `data-w-icon`. */
function widthOf(el: Element): number {
  if (el.hasAttribute("data-ovf-hidden") || (el as HTMLElement).hidden) return 0;
  if (el.closest("[data-as-button]") && (el.matches("[data-chip]") || el.matches(".kui-chip-more"))) return 0;
  if (el.matches(".kui-chiprow:not([data-as-button]) > .kui-chip-button")) return 0;
  if (el.matches(".kui-ovf:not([data-overflowing]) > .kui-ovf-more")) return 0;
  if (el.hasAttribute("data-ovf-icon") && el.getAttribute("data-w-icon")) return Number(el.getAttribute("data-w-icon"));
  if (el.matches(".kui-otabs[data-collapsed] > .key-segmented, .kui-otabs:not([data-overflowing]) > .kui-otabs-more, .key-segmented-pill")) return 0;
  // A tab row is as wide as its tabs.
  if (el.matches(".key-segmented, .key-segmented-track")) return [...el.children].reduce((sum, c) => sum + widthOf(c), 0);
  const own = el.getAttribute("data-w") ?? el.firstElementChild?.getAttribute("data-w");
  return own ? Number(own) : 30;
}
const original = Element.prototype.getBoundingClientRect;
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "offsetParent", { configurable: true, get: () => document.body });
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const row = this.closest("[data-row-w]");
    if (this === row) {
      const w = Number(row.getAttribute("data-row-w"));
      return { x: 0, y: 0, left: 0, top: 0, width: w, height: 28, right: w, bottom: 28, toJSON() {} } as DOMRect;
    }
    const parent = this.parentElement;
    if (!parent) return original.call(this);
    let left = 0;
    for (const sibling of parent.children) {
      if (sibling === this) break;
      left += widthOf(sibling);
    }
    const w = widthOf(this);
    return { x: left, y: 0, left, top: 0, width: w, height: 28, right: left + w, bottom: 28, toJSON() {} } as DOMRect;
  };
});
afterAll(() => {
  Element.prototype.getBoundingClientRect = original;
  delete (HTMLElement.prototype as { offsetParent?: unknown }).offsetParent;
});

test("the shared pane tiers", () => {
  expect([paneTier(300), paneTier(519), paneTier(520), paneTier(760), paneTier(1200)]).toEqual(["narrow", "narrow", "medium", "wide", "wide"]);
});

test("a toolbar drops labels first, then parks the lowest priority in a More menu that presses it", async () => {
  const pressed = vi.fn();
  const host = document.body.appendChild(document.createElement("div"));
  host.setAttribute("data-row-w", "250");
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <OverflowToolbar label="Actions">
        <OverflowItem id="search" priority={0} label="Search"><input data-w="100" /></OverflowItem>
        <OverflowItem id="media" priority={2} collapse="icon" label="Add web or media…"><button data-w="100" data-w-icon="30" onClick={pressed}>Add web or media…</button></OverflowItem>
        <OverflowItem id="add" priority={0} label="Add"><button data-w="100">Add</button></OverflowItem>
      </OverflowToolbar>,
    ),
  );
  // Rows measure their own box: give the toolbar the host's width.
  host.querySelector(".kui-ovf")!.setAttribute("data-row-w", "250");
  await act(async () => root.render(
    <OverflowToolbar label="Actions">
      <OverflowItem id="search" priority={0} label="Search"><input data-w="100" /></OverflowItem>
      <OverflowItem id="media" priority={2} collapse="icon" label="Add web or media…"><button data-w="100" data-w-icon="30" onClick={pressed}>Add web or media…</button></OverflowItem>
      <OverflowItem id="add" priority={0} label="Add"><button data-w="100">Add</button></OverflowItem>
    </OverflowToolbar>,
  ));
  await act(settle);
  const media = host.querySelector<HTMLElement>('[data-ovf-item="media"]')!;
  expect(media.hasAttribute("data-ovf-hidden")).toBe(true);
  expect(host.querySelector('[data-ovf-item="add"]')!.hasAttribute("data-ovf-hidden")).toBe(false);
  const more = host.querySelector<HTMLButtonElement>(".kui-ovf-more")!;
  await act(async () => more.click());
  const items = [...document.querySelectorAll<HTMLButtonElement>(".kui-overflow-menu [role=menuitem]")];
  expect(items.map((b) => b.textContent)).toEqual(["Add web or media…"]);
  await act(async () => items[0].click());
  expect(pressed).toHaveBeenCalledTimes(1);
  expect(document.querySelector(".kui-overflow-menu")).toBeNull();
});

test("tabs that do not fit go into a pop-up, never the current one", async () => {
  const chosen = vi.fn();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const tabs = ["All", "Unfiled", "Recent", "Duplicates", "Trash"].map((label) => ({ id: label.toLowerCase(), label }));
  const render = () => root.render(<OverflowTabs label="Views" value="trash" onChange={chosen} tabs={tabs} />);
  await act(async () => render());
  host.querySelector(".kui-otabs")!.setAttribute("data-row-w", "260");
  for (const tab of host.querySelectorAll("[role=tab]")) tab.setAttribute("data-w", "60");
  await act(async () => render());
  await act(settle);
  const hidden = [...host.querySelectorAll<HTMLElement>("[role=tab][data-ovf-hidden]")].map((t) => t.dataset.tab);
  expect(hidden.length).toBeGreaterThan(0);
  expect(hidden).not.toContain("trash");
  await act(async () => host.querySelector<HTMLButtonElement>(".kui-otabs-more")!.click());
  const listed = [...document.querySelectorAll(".kui-overflow-menu [role=menuitemcheckbox]")].map((b) => b.textContent?.replace("✓", ""));
  expect(listed).toEqual(tabs.filter((t) => hidden.includes(t.id)).map((t) => t.label));
});

test("a narrow chip row becomes one Filters pop-up that lists every chip and counts what is on", async () => {
  const toggled = vi.fn();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const chips = [
    { id: "pdf", label: "PDFs", pressed: true, onToggle: () => toggled("pdf") },
    { id: "web", label: "Web pages", onToggle: () => toggled("web") },
  ];
  await act(async () => root.render(<ChipRow label="Kinds" chips={chips} />));
  host.querySelector(".kui-chiprow")!.setAttribute("data-row-w", "200");
  await act(async () => root.render(<ChipRow label="Kinds" chips={chips} />));
  await act(settle);
  const row = host.querySelector(".kui-chiprow")!;
  expect(row.hasAttribute("data-as-button")).toBe(true);
  const button = host.querySelector<HTMLButtonElement>(".kui-chip-button")!;
  expect(button.textContent).toContain("1 on");
  await act(async () => button.click());
  const entries = [...document.querySelectorAll<HTMLButtonElement>(".kui-overflow-menu [role=menuitemcheckbox]")];
  expect(entries.map((e) => e.getAttribute("aria-checked"))).toEqual(["true", "false"]);
  await act(async () => entries[1].click());
  expect(toggled).toHaveBeenCalledWith("web");
});
