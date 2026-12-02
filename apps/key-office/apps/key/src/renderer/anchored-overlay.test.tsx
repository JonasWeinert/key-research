// The shared anchored overlay (@key/design-system/anchored): it takes over placing, and lets go.
// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { useRef } from "react";
import { afterEach, expect, test } from "vitest";
import { anchorDetailsMenus, anchorMenuPanels, anchorTo, useAnchoredOverlay } from "@key/design-system/anchored";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const settle = () => new Promise((r) => setTimeout(r, 0));
afterEach(() => (document.body.innerHTML = ""));
// jsdom lays nothing out: give it a 1024×768 window to place things in.
Object.defineProperty(document.documentElement, "clientWidth", { value: 1024, configurable: true });
Object.defineProperty(document.documentElement, "clientHeight", { value: 768, configurable: true });

test("anchors a floating element as fixed and gives its inline caps back when stopped", async () => {
  const anchor = document.body.appendChild(document.createElement("button"));
  const panel = document.body.appendChild(document.createElement("div"));
  panel.style.maxHeight = "200px";
  const stop = anchorTo(anchor, panel, { placement: "bottom-end" });
  await settle();
  expect(panel.style.position).toBe("fixed");
  expect(panel.hasAttribute("data-floating")).toBe(true);
  expect(panel.getAttribute("data-placement")).toMatch(/^(bottom|top)/);
  stop();
  expect(panel.hasAttribute("data-floating")).toBe(false);
  expect(panel.style.maxHeight).toBe("200px");
});

test("an overlay not yet placed is unseen but stays focusable, and shows once placed", async () => {
  const anchor = document.body.appendChild(document.createElement("button"));
  const panel = document.body.appendChild(document.createElement("div"));
  panel.style.opacity = "0.9";
  const stop = anchorTo(anchor, panel);
  // A picker focuses its field on mount, before placement lands: visibility would drop that.
  expect(panel.style.visibility).not.toBe("hidden");
  expect(panel.style.opacity).toBe("0");
  expect(panel.style.pointerEvents).toBe("none");
  await settle();
  expect(panel.style.opacity).toBe("0.9");
  expect(panel.style.pointerEvents).toBe("");
  stop();
});

test("a point anchor that moves moves the overlay without re-anchoring it", async () => {
  const seen: number[] = [];
  function Menu({ x }: { x: number }) {
    const ref = useRef<HTMLDivElement>(null);
    useAnchoredOverlay(true, ref, { x, y: 10 }, { onPlace: (_, at) => seen.push(at.x) });
    return <div ref={ref} />;
  }
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(<Menu x={40} />));
  await act(settle);
  await act(async () => root.render(<Menu x={90} />));
  await act(settle);
  expect(seen.at(-1)! - seen[0]).toBe(50);
  await act(async () => root.unmount());
});

test("details menus and kx-menu panels hang from their trigger while open", async () => {
  anchorDetailsMenus();
  anchorMenuPanels();
  document.body.innerHTML = `<details class="kx-menu"><summary>More</summary><div style="position:absolute;right:0">Items</div></details>`;
  const details = document.querySelector("details")!;
  const panel = details.querySelector("div")!;
  details.open = true;
  details.dispatchEvent(new Event("toggle"));
  await settle();
  expect(panel.hasAttribute("data-floating")).toBe(true);
  details.open = false;
  await settle();
  expect(panel.hasAttribute("data-floating")).toBe(false);
  expect(panel.style.position).toBe("");

  const menu = document.body.appendChild(document.createElement("div"));
  menu.className = "kx-menu";
  menu.innerHTML = `<button>Filter</button>`;
  const sheet = document.createElement("div");
  sheet.style.position = "absolute";
  menu.appendChild(sheet);
  await settle();
  expect(sheet.hasAttribute("data-floating")).toBe(true);
  sheet.remove();
  await settle();
  expect(sheet.hasAttribute("data-floating")).toBe(false);
});

test("a popover too tall for either side stays above or below its anchor, on the roomier side", async () => {
  // Near a narrow pane's bottom: 500px of popover, 330px below the anchor and 400px above.
  const anchor = document.body.appendChild(document.createElement("button"));
  anchor.getBoundingClientRect = () => new DOMRect(980, 420, 18, 18);
  const panel = document.body.appendChild(document.createElement("div"));
  panel.style.width = "300px";
  panel.style.height = "500px";
  Object.defineProperties(panel, { offsetWidth: { value: 300 }, offsetHeight: { value: 500 } });
  const stop = anchorTo(anchor, panel);
  await settle();
  // Never swung to the anchor's left, where it would be pinned to the window's edge.
  expect(panel.getAttribute("data-placement")).toMatch(/^top/);
  stop();
});
