// @vitest-environment jsdom
// The reading status control (moved from the shell's actions-hygiene-views test): a named
// source's status menu sets a status by hand through the plugin's typed action, and "Follow my
// reading" gives it back to the reader.
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ReadingStatusControl, SourceSummary, useReading } from "../ui/reading-ui";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root, container: HTMLDivElement;
const workspaceId = "named-library";
const entry = { seq: 1, kind: "edit", label: "Mark as read", count: 1, createdAt: 0, ids: ["a"] };
let reading: Record<string, unknown>;
const actions: { name: string; params: Record<string, unknown> }[] = [];
beforeEach(() => {
  reading = { status: "reading", manual: false, pagesRead: 1 };
  actions.length = 0;
  (window as unknown as { key: unknown }).key = {
    on: () => () => {},
    action: async (name: string, params: Record<string, unknown>) => {
      actions.push(structuredClone({ name, params }));
      expect(params.workspaceId).toBe(workspaceId);
      if (name === "library.reading.get") return structuredClone(reading);
      if (name === "library.reading.set") return { affected: 1, entry };
      throw Error(`Unexpected action ${name}`);
    },
  };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});
const invoke: Invoke = (async (command: string) => {
  throw Error(`No raw host call expected: ${command}`);
}) as Invoke;
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label)!;
const click = (label: string) => act(async () => button(label).click());
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

it("keeps named-source reading status menus and explicit automatic reset", async () => {
  function Reading() {
    const state = useReading(invoke, workspaceId, "a");
    return <ReadingStatusControl invoke={invoke} workspaceId={workspaceId} ids={["a"]} status={state?.status} manual={state?.manual} />;
  }
  await act(async () => root.render(<Reading />));
  await settle();
  await click("Reading status: In progress");
  reading = { status: "read", manual: true, pagesRead: 1 };
  await click("Read");
  await settle();
  expect(actions.find((a) => a.name === "library.reading.set")).toEqual({ name: "library.reading.set", params: { ids: ["a"], status: "read", workspaceId } });
  await click("Reading status: Read");
  await click("Follow my reading");
  await settle();
  expect(actions.filter((a) => a.name === "library.reading.set").at(-1)?.params).toEqual({ ids: ["a"], status: null, workspaceId });
});

it("hangs the status menu from its button, wherever the button is drawn", async () => {
  // A narrow split: nothing answers at the button's corner (jsdom has no hit testing at all),
  // so a menu placed by coordinates would have nothing to hang from. The window is 1024×768.
  const html = document.documentElement;
  Object.defineProperty(html, "clientWidth", { value: 1024, configurable: true });
  Object.defineProperty(html, "clientHeight", { value: 768, configurable: true });
  await act(async () => root.render(<ReadingStatusControl invoke={invoke} workspaceId={workspaceId} ids={["a"]} status="unread" />));
  const trigger = button("Reading status: Unread");
  trigger.getBoundingClientRect = () => new DOMRect(600, 100, 80, 22);
  await click("Reading status: Unread");
  const menu = document.querySelector<HTMLElement>('[role=menu][aria-label="Reading status"]')!;
  expect(menu).toBeTruthy();
  expect(menu.hasAttribute("data-floating")).toBe(true);
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  await settle();
  // Under the button (bottom-start, 4px gap), not at a remembered point.
  expect(menu.style.position).toBe("fixed");
  expect(menu.style.top).toBe("126px");
  expect(menu.style.left).toBe("600px");
  delete (html as { clientWidth?: number }).clientWidth;
  delete (html as { clientHeight?: number }).clientHeight;
});

it("summarises a source's reading under its title, and nothing for a source never opened", async () => {
  reading = { status: "reading", manual: false, pagesRead: 4, pageCount: 10, openedAt: Date.now() };
  await act(async () => root.render(<SourceSummary invoke={invoke} workspaceId={workspaceId} sourceId="a" />));
  await settle();
  expect(container.textContent).toMatch(/^In progress · opened .+ · 4 of 10 pages seen$/);
  reading = { status: "unread", manual: false, pagesRead: 0 };
  await act(async () => root.render(<SourceSummary invoke={invoke} workspaceId={workspaceId} sourceId="b" />));
  await settle();
  expect(container.textContent).toBe("");
});
