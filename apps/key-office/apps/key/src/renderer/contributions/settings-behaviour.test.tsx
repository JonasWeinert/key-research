// @vitest-environment jsdom
// Before/after behaviour of the settings-page contribution point on the real Key Settings
// window: its sidebar groups, search, "Found in Workspace Settings" and where section ids lead.
// B1_BEFORE=1 runs it on the code before the contribution point.
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../GlobalDrawer", () => ({ GlobalDrawer: ({ children }: { children: React.ReactNode }) => children }));
import Settings from "../Settings";
import { settingsTarget } from "../settings-catalog";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  (window as unknown as { key: unknown }).key = { on: () => () => {} };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const nav = () =>
  [...document.querySelectorAll(".kx-settings-nav-group")].map((group) => [...group.querySelectorAll("h4, button")].map((el) => `${el.getAttribute("data-section") ?? el.getAttribute("data-elsewhere") ?? el.tagName.toLowerCase()}:${el.textContent?.trim()}`));

it("lists Key Settings' pages in groups and finds pages of both windows", async () => {
  const info = { version: "1.0.0", electron: "1", userData: "/Users/x/Key", workspaceParent: "/Users/x/Libraries", modelDir: "/Users/x/Models" } as never;
  const props = { section: "about" as const, onSection: () => {}, invoke: (async () => null) as never, workspaces: [], settings: {} as never, info, onSettings: () => {}, onClose: () => {}, onShowWelcome: () => {}, onOpenLibrary: () => {}, onWorkspacesChanged: () => {} };
  await act(async () => root.render(<Settings {...props} />));
  const all = nav();
  const search = document.querySelector<HTMLInputElement>(".kx-settings-search input")!;
  const found: Record<string, string[][]> = {};
  for (const query of ["citation", "zotero", "keys", "nothing-matches"]) {
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(search, query);
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    found[query] = nav();
  }
  expect({ all, found, heading: document.querySelector(".kx-settings-body h1")?.textContent }).toMatchSnapshot();
  expect(["general", "libraries", "zotero", "feeds", "about", "nope", { window: "workspace", section: "citations" }, { section: "citations" }].map(settingsTarget)).toMatchSnapshot();
});
