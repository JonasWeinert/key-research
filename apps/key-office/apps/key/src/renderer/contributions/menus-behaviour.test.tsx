// @vitest-environment jsdom
// Before/after behaviour of the menus contribution point on the real controls: the item context
// menu (right-click through ItemLayer, and itemMenuEntries as every view calls it), the entity
// choices, the relation map's source menu entries and the selection actions the library and
// Inbox panels show. B1_BEFORE=1 runs it against the code before the contribution point.
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../item-actions", async (original) => ({ ...(await original<typeof import("../item-actions")>()), toast: () => {} }));
import { ItemLayer, itemMenuEntries, selectItems, type MenuEntry } from "../item-ui";
// The library's entries (Rename file…, Delete…, an entity's) and its entity popover, as the app loads them.
import "../../../../../../../plugins/org.key.library/ui";
import { setShellContext } from "../item-actions";
import { entityChoices } from "../../../../../../../plugins/org.key.library/ui/entity-ui";
import * as selection from "../selection-actions";
import type { ItemLink } from "../item-link";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const before = !!process.env.B1_BEFORE;
// Menus label shortcuts for the platform they run on; these are the Mac ones.
Object.defineProperty(navigator, "platform", { value: "MacIntel", configurable: true });
const rows = (entries: (MenuEntry | "-")[]) => entries.map((e) => (e === "-" ? "-" : [e.label, e.icon ?? "", e.shortcut ?? "", e.disabled ? "disabled" : ""].join(" | ").replace(/( \| )+$/, "")));
const item = (kind: ItemLink["kind"], id: string, title: string, anchor?: string) => ({ item: { kind, id, ...(anchor ? { anchor } : {}) } as ItemLink, title });
// Registered the way ReferenceLibrary and the review entry do, before (one argument) and after (owner first).
const register = (owner: string, action: Record<string, unknown>) => {
  const fn = selection.registerSelectionAction as unknown as (...args: unknown[]) => () => void;
  return before ? fn(action) : fn(owner, action);
};

let host: HTMLDivElement, root: Root;
beforeEach(() => {
  (window as unknown as { key: unknown }).key = { on: () => () => {} };
  setShellContext({ invoke: (async () => null) as never, workspaceId: "w1" });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  selectItems([]);
});

it("builds every item context menu from its entries, in groups, with derived shortcuts", () => {
  const off = [
    register("org.key.fill", { id: "fill.run", label: "Fill with AI…", icon: "sparkle", group: "ai", kinds: ["library"], title: "Fill a property with AI or a rule", run: () => {} }),
    register("org.key.review", { id: "review.send", label: "Send to review…", icon: "checklist", group: "organise", kinds: ["library", "inbox"], run: () => {} }),
  ];
  try {
    const cases = {
      source: [item("source", "s1", "Growth")],
      sources: [item("source", "s1", "Growth"), item("source", "s2", "Inequality")],
      highlight: [item("source", "s1", "A quote", "highlight:h1")],
      note: [item("note", "n1", "Ideas")],
      mixed: [item("source", "s1", "Growth"), item("note", "n1", "Ideas")],
      canvas: [item("canvas", "c1", "Board")],
      file: [item("file", "f1", "data.csv")],
      person: [item("person", "p1", "Ada Lovelace")],
      people: [item("person", "p1", "Ada"), item("person", "p2", "Grace")],
    };
    const menus = Object.fromEntries(Object.entries(cases).map(([name, items]) => [name, rows(itemMenuEntries(items))]));
    expect(menus).toMatchSnapshot();
    const extra: MenuEntry = { label: "Remove from canvas", icon: "trash", shortcut: "⌫", run: () => {} };
    expect(rows(itemMenuEntries(cases.source, [extra]))).toMatchSnapshot("with a view's own entries");
  } finally {
    off.forEach((dispose) => dispose());
  }
});

it("offers selection actions to the panels by kind and group", () => {
  const off = [
    register("org.key.fill", { id: "fill.run", label: "Fill with AI…", icon: "sparkle", group: "ai", kinds: ["library"], run: () => {} }),
    register("org.key.review", { id: "review.send", label: "Send to review…", icon: "checklist", group: "organise", kinds: ["library", "inbox"], run: () => {} }),
  ];
  try {
    const ids = (ctx: selection.SelectionContext, group?: selection.SelectionGroup) => selection.selectionActionsFor(ctx, group).map((a) => `${a.id}:${a.label}:${a.icon}:${a.group ?? ""}`);
    expect(ids({ workspaceId: "w1", sourceIds: ["s1"] })).toEqual(["fill.run:Fill with AI…:sparkle:ai", "review.send:Send to review…:checklist:organise"]);
    expect(ids({ workspaceId: "w1", sourceIds: ["s1"] }, "ai")).toEqual(["fill.run:Fill with AI…:sparkle:ai"]);
    expect(ids({ workspaceId: "w1", kind: "inbox", sourceIds: [], itemIds: ["i1"] })).toEqual(["review.send:Send to review…:checklist:organise"]);
  } finally {
    off.forEach((dispose) => dispose());
  }
});

it("draws the entity choices and runs the menu a right-click opens", async () => {
  expect(rows(entityChoices({ kind: "person", id: "p1", name: "Ada" }))).toEqual(["Search library | search", "Open overview | external | ↩"]);
  await act(async () => root.render(<ItemLayer />));
  const row = document.createElement("div");
  row.setAttribute("data-item", "key://source/s1");
  row.setAttribute("data-item-title", "Growth");
  document.body.append(row);
  try {
    await act(async () => void row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 })));
    const menu = document.querySelector(".kx-item-menu")!;
    const drawn = [...menu.children].map((el) => (el.tagName === "HR" ? "-" : [el.textContent?.replace(el.querySelector("kbd")?.textContent ?? "", "") ?? "", el.querySelector("kbd")?.textContent ?? ""].join(" | ").replace(/ \| $/, "")));
    expect(drawn).toMatchSnapshot();
  } finally {
    row.remove();
  }
});

it.skipIf(before)("labels menu shortcuts from the person's keymap", async () => {
  const { setEffectiveKeymap } = await import("./shortcuts");
  setEffectiveKeymap({ "copy-link": ["Mod+Shift+l"], "send-to": [] });
  try {
    const entries = itemMenuEntries([item("source", "s1", "Growth")]).filter((e): e is MenuEntry => e !== "-");
    expect(entries.find((e) => e.label === "Copy link")?.shortcut).toBe("⌘⇧L");
    expect(entries.find((e) => e.label === "Send to canvas or note…")?.shortcut).toBeUndefined();
    expect(entries.find((e) => e.label === "Share…")?.shortcut).toBe("⌥⌘S");
  } finally {
    setEffectiveKeymap({});
  }
});
