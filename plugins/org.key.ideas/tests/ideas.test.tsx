// @vitest-environment jsdom
// org.key.ideas in the renderer (I1, R9): the seam the readers draw the idea menu from, the item
// menu's Promote to Idea… for highlights only, the menu's New Idea and add-to-idea, and the
// promoted marks; turned off, the seam and the entry leave at once.
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { kernelPlugins, resetPluginsForTest } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { seam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { contributedMenu } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import { itemWhenContext } from "../../../apps/key-office/apps/key/src/renderer/item-menu";
import { promotedText } from "../../../apps/key-office/apps/key/src/renderer/annotations/ideas";
import type { IdeasPromote } from "../ui/api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const asked: [string, Record<string, unknown>][] = [];
(globalThis as { key?: object }).key = {
  on: () => () => {},
  actionWindowId: () => 1,
  action: vi.fn(async (name: string, params: Record<string, unknown>) => {
    asked.push([name, params]);
    if (name === "ideas.list") return [{ id: "i1", title: "Sleep and memory", updatedAt: 1, highlights: 2, sources: 1 }];
    if (name === "ideas.promoted") return [{ highlightId: "h1", ideaId: "i1", ideaTitle: "Sleep and memory" }];
    if (name === "ideas.attach") return { id: "i1", title: "Sleep and memory", added: 1 };
    if (name === "ideas.promote") return { id: "i2", title: "Naps", added: 1 };
    return null;
  }),
};
beforeAll(async () => {
  await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
});
afterEach(() => {
  asked.length = 0;
  resetPluginsForTest();
});

const ideas = () => seam<IdeasPromote>("org.key.ideas.promote");
const promoteEntry = (items: { item: { kind: string; id: string; anchor?: string }; title: string }[]) =>
  contributedMenu("item/context", itemWhenContext({ items: items as never, workspaceId: "w1", invoke: (async () => null) as never })).some((e) => e.data.action === "promote-to-idea");

it("offers Promote to Idea… for highlights only, and promoted marks", async () => {
  expect(ideas()).toBeTruthy();
  expect(promoteEntry([{ item: { kind: "source", id: "s1", anchor: "highlight:h1" }, title: "A" }])).toBe(true);
  expect(promoteEntry([{ item: { kind: "source", id: "s1" }, title: "A" }])).toBe(false);
  expect(await ideas()!.promoted("w1", "s1")).toEqual([{ highlightId: "h1", ideaId: "i1", ideaTitle: "Sleep and memory" }]);
  expect(promotedText(["A", "B"])).toBe("Promoted to “A” and “B”");
});

it("adds the highlights to the idea chosen, or makes a new one", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const { IdeaChooser } = ideas()!;
  const draw = () => <IdeaChooser workspaceId="w1" annotationIds={["h1", "h2"]} anchor={new DOMRect(10, 10, 10, 10)} onClose={() => root.render(<></>)} />;
  await act(async () => root.render(draw()));
  const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === label)!;
  await act(async () => button("Sleep and memory").click());
  expect(asked.find(([name]) => name === "ideas.attach")?.[1]).toEqual({ workspaceId: "w1", ideaId: "i1", annotationIds: ["h1", "h2"] });
  await act(async () => root.render(draw()));
  await act(async () => button("New Idea").click());
  expect(asked.find(([name]) => name === "ideas.promote")?.[1]).toEqual({ workspaceId: "w1", annotationIds: ["h1", "h2"] });
  act(() => root.unmount());
});

it("takes the seam and the item entry away while off", async () => {
  await kernelPlugins.setEnabled({ pluginId: "org.key.ideas", enabled: false });
  expect(ideas()).toBeUndefined();
  expect(promoteEntry([{ item: { kind: "source", id: "s1", anchor: "highlight:h1" }, title: "A" }])).toBe(false);
  await kernelPlugins.setEnabled({ pluginId: "org.key.ideas", enabled: true });
  expect(ideas()).toBeTruthy();
});
