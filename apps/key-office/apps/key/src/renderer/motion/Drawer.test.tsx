// The modal panel's first focus: content that focuses itself keeps it, else the panel picks.
// @vitest-environment jsdom
import { act, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test } from "vitest";
import { Drawer } from "./Drawer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => (document.body.innerHTML = ""));

function SelfFocusing() {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  return <><button type="button">Close</button><input ref={input} aria-label="Find" /></>;
}

async function open(children: React.ReactNode) {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<Drawer open presentation="sheet" label="Sheet" onClose={() => {}} onExitComplete={() => {}}>{children}</Drawer>));
  return root;
}

test("a field that focuses itself on mount keeps focus over the sheet's first button", async () => {
  const root = await open(<SelfFocusing />);
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Find");
  await act(async () => root.unmount());
});

test("without one, the panel focuses its first control", async () => {
  const root = await open(<><button type="button">Close</button><input aria-label="Find" /></>);
  expect(document.activeElement?.textContent).toBe("Close");
  await act(async () => root.unmount());
});
