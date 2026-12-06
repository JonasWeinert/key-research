// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
vi.mock("../GlobalDrawer", () => ({ GlobalDialog: ({ children }: { children: import("react").ReactNode }) => children }));
import Palette from "../Palette";
import { CommandRegistry } from "./registry";
import { commandSpec, paletteCommands } from "./catalog";
it("renders the effective binding in the existing palette", () => {
  const registry = new CommandRegistry();
  registry.register(commandSpec({ id: "copy-link", label: "Copy link", icon: "link", run() {} }));
  const commands = paletteCommands(registry, {}, { "copy-link": ["Mod+Shift+l"] }, "mac");
  const html = renderToStaticMarkup(<Palette invoke={async () => [] as never} workspaceId="mock" label="Commands" placeholder="Command" commands={commands} onPick={() => {}} onClose={() => {}} />);
  expect(html).toContain('<kbd class="kx-palette-kbd">⌘⇧L</kbd>');
  expect(html).toContain("Copy link");
  expect(html).not.toContain("⌘L");
});
it("is a combobox over one listbox, its row in front the active descendant (X1)", () => {
  const registry = new CommandRegistry();
  registry.register(commandSpec({ id: "copy-link", label: "Copy link", icon: "link", run() {} }));
  const commands = paletteCommands(registry, {}, {}, "mac");
  const doc = new DOMParser().parseFromString(renderToStaticMarkup(<Palette invoke={async () => [] as never} workspaceId="mock" label="Commands" placeholder="Command" commands={commands} onPick={() => {}} onClose={() => {}} />), "text/html");
  const field = doc.querySelector('input[role="combobox"]')!;
  const list = doc.getElementById(field.getAttribute("aria-controls")!)!;
  expect(list.getAttribute("role")).toBe("listbox");
  const option = doc.getElementById(field.getAttribute("aria-activedescendant")!)!;
  expect(option.getAttribute("role")).toBe("option");
  expect(option.getAttribute("aria-selected")).toBe("true");
  expect(list.contains(option)).toBe(true);
});
