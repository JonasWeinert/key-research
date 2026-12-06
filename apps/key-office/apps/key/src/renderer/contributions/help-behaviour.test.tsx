// @vitest-environment jsdom
// The help point: plugins' manifest topics in the palette and the Help menu (as commands in
// the Help category), a switched-off plugin's topics gone, and a topic's sheet with its
// summary, the package's explanation and its links.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { helpCommandId, helpTopics, HelpTopicHost, openHelpTopic } from "./help";
import { menus } from "./menus";
import { kernelPlugins, resetPluginsForTest } from "./lifecycle";
import { commandSpec } from "../commands/catalog";
import { helpOwner } from "../help-content";
import { helpMenu, menuCommands } from "../../main/command-menu";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
const openUrl = vi.fn(async () => undefined);
// The sheet frame is the shell's overlay (tested in actions-shell-verbs); here, its content.
vi.mock("../GlobalDrawer", () => ({ GlobalDrawer: ({ children }: { children: unknown }) => children }));
vi.mock("../actions-shell", () => ({ shellUi: { openUrl: (...a: unknown[]) => openUrl(...(a as [])) } }));
beforeAll(async () => {
  await import("../plugin-index");
});
let root: Root | undefined;
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
  resetPluginsForTest();
  document.body.innerHTML = "";
});

const paletteHelp = () => menus.visible({}, (d) => d.menu === "palette" && d.action.startsWith("help.")).map((e) => e.data.title);

it("lists the packages' manifest topics in the palette, by plugin", () => {
  const topics = helpTopics.all().map((t) => `${t.owner}/${t.data.id}`);
  for (const id of ["org.key.review/systematic-reviews", "org.key.feeds/feeds", "org.key.literature/database-search", "org.key.fill/property-fill", "org.key.zotero/zotero"]) expect(topics).toContain(id);
  expect(paletteHelp()).toContain("Help: Systematic reviews");
  // Their explanations are the packages' own.
  expect(helpOwner("review.what")).toBe("org.key.review");
});

it("puts each topic in the Help menu as a command in the Help category", () => {
  const spec = commandSpec({ id: helpCommandId("org.key.review", "systematic-reviews"), label: "Help: Systematic reviews", icon: "help", run: () => {} });
  expect(spec.category).toBe("Help");
  const [menu] = helpMenu<{ role?: string; submenu?: { id?: string; label?: string }[] }>(menuCommands([{ id: spec.id, title: spec.title, category: spec.category }, { id: "palette", title: "Commands…", category: "Find" }]));
  expect(menu.role).toBe("help");
  expect(menu.submenu).toEqual([{ id: "command:help.org.key.review.systematic-reviews", label: "Systematic reviews" }]);
  expect(helpMenu(menuCommands([{ id: "palette", title: "Commands…", category: "Find" }]))).toEqual([]);
});

it("takes a switched-off plugin's topics away and brings them back", async () => {
  await kernelPlugins.setEnabled({ pluginId: "org.key.review", enabled: false });
  expect(paletteHelp()).not.toContain("Help: Systematic reviews");
  expect(helpTopics.all().some((t) => t.owner === "org.key.review")).toBe(false);
  expect(paletteHelp()).toContain("Help: Feeds and alerts");
  await kernelPlugins.setEnabled({ pluginId: "org.key.review", enabled: true });
  expect(paletteHelp()).toContain("Help: Systematic reviews");
});

it("opens a topic's sheet with its summary, explanation and links", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<HelpTopicHost />));
  expect(document.querySelector(".kx-help-topic")).toBeNull();
  await act(async () => openHelpTopic("org.key.review", "systematic-reviews"));
  const sheet = document.querySelector(".kx-help-topic")!;
  expect(sheet.querySelector("h2")!.textContent).toBe("Systematic reviews");
  expect(sheet.textContent).toContain("Systematic review");
  expect(sheet.textContent).toContain("How a review runs in Key");
  // The explanation the package contributes, in full.
  expect(sheet.textContent).toContain("What is a systematic review?");
  const links = [...sheet.querySelectorAll(".kx-help-topic-link")].map((b) => b.querySelector("span")!.textContent);
  expect(links).toEqual(["PRISMA 2020 statement", "Cochrane Handbook"]);
  await act(async () => (sheet.querySelector(".kx-help-topic-link") as HTMLButtonElement).click());
  expect(openUrl).toHaveBeenCalledWith({ url: "https://www.prisma-statement.org/prisma-2020" });
  // Opening a link leaves for Key's browser: the sheet makes way.
  expect(document.querySelector(".kx-help-topic")).toBeNull();
});
