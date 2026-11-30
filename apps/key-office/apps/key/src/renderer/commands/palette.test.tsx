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
