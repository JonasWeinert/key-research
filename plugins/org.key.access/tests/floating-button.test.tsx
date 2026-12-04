// @vitest-environment jsdom
// Settings › Library access › Floating button: the browser extension's own settings, read and
// written through the browser bridge's typed actions only (`browserBridge.pill.get` / `.set`),
// and drawn again when a browser changes them ("access-changed").
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it } from "vitest";
import { FloatingButton } from "../ui/FloatingButton";
import type { PillSettings } from "../ui/actions";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const defaults = (): PillSettings => ({ enabled: true, categories: { academic: true, preprint: true, book: true, video: true, news: false, editors: true }, allow: [], block: ["ads.example"] });
let stored: PillSettings;
const asked: { name: string; params: Record<string, unknown> }[] = [];
const listeners = new Map<string, () => void>();
const site = (value: string) => value.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/+$/, "");
(globalThis as { key?: object }).key = {
  on: (channel: string, listener: () => void) => (listeners.set(channel, listener), () => listeners.delete(channel)),
  action: async (name: string, params: Record<string, unknown>) => {
    asked.push({ name, params });
    if (name === "browserBridge.pill.set") {
      // As the bridge does: what is not a site is dropped.
      const next = params.settings as PillSettings;
      stored = { ...next, allow: next.allow.map(site).filter((s) => s.includes(".") && !s.includes(" ")), block: next.block.map(site).filter((s) => s.includes(".") && !s.includes(" ")) };
    }
    return { settings: stored, changedAt: 1 };
  },
};
beforeEach(() => {
  stored = defaults();
  asked.length = 0;
});

async function draw() {
  const host = document.createElement("div");
  document.body.append(host);
  await act(async () => createRoot(host).render(<FloatingButton />));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  return host;
}
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

it("shows the extension's settings with its own labels", async () => {
  const host = await draw();
  expect(asked.map((a) => a.name)).toEqual(["browserBridge.pill.get"]);
  expect(host.textContent).toContain("Floating button");
  expect(host.textContent).toContain("Show the floating button");
  for (const label of ["Academic articles", "Preprints", "Books", "Videos", "News", "Editors", "Always show on", "Never show on", "ads.example"]) expect(host.textContent).toContain(label);
  const news = [...host.querySelectorAll("label")].find((l) => l.textContent === "News")!.querySelector("input")!;
  expect(news.checked).toBe(false);
});

it("writes every change through the bridge's typed action", async () => {
  const host = await draw();
  const toggle = host.querySelector<HTMLInputElement>('input[aria-label="Show the floating button"]')!;
  await act(async () => toggle.click());
  await settle();
  expect(asked.at(-1)).toEqual({ name: "browserBridge.pill.set", params: { settings: { ...defaults(), enabled: false } } });
  // Off: the kinds of page cannot be chosen, the site lists can.
  const books = [...host.querySelectorAll("label")].find((l) => l.textContent === "Books")!.querySelector("input")!;
  expect(books.disabled).toBe(true);
  await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Remove ads.example"]')!.click());
  await settle();
  expect(stored.block).toEqual([]);
});

it("adds a site, and says so when it is not one", async () => {
  const host = await draw();
  const input = host.querySelector<HTMLInputElement>('input[aria-label="Add a site to always show on"]')!;
  await act(async () => type(input, "https://Nature.com/"));
  await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  await settle();
  expect(stored.allow).toEqual(["nature.com"]);
  expect(host.textContent).toContain("nature.com");
  await act(async () => type(input, "not a site"));
  await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  await settle();
  expect(stored.allow).toEqual(["nature.com"]);
  expect(host.textContent).toContain("“not a site” is not a site.");
});

it("draws them again when a browser changed them", async () => {
  const host = await draw();
  stored = { ...defaults(), block: ["changed-in-chrome.example"] };
  await act(async () => listeners.get("access-changed")!());
  await settle();
  expect(host.textContent).toContain("changed-in-chrome.example");
});
