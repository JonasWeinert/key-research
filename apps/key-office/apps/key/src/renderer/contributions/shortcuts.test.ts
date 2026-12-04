import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CommandRegistry } from "../commands/registry";
import { withKeys, withShortcut } from "./shortcuts";

const plugin = (path: string) => readFileSync(new URL(`../../../../../../../plugins/${path}`, import.meta.url), "utf8");

describe("hover texts with shortcuts", () => {
  it("label a surface's own command before it registers, in the formatter's order and the person's keys", () => {
    const spec = { id: "pdf.reading", keys: { mac: ["Mod+Shift+r"], windows: ["Mod+Shift+r"], linux: ["Mod+Shift+r"] } };
    const registry = new CommandRegistry();
    expect(withShortcut("Reading mode", "pdf.reading", { registry, keymap: {}, platform: "mac", spec })).toBe("Reading mode (⌘⇧R)");
    expect(withShortcut("Reading mode", "pdf.reading", { registry, keymap: {}, platform: "windows", spec })).toBe("Reading mode (Ctrl+Shift+R)");
    expect(withShortcut("Reading mode", "pdf.reading", { registry, keymap: { "pdf.reading": ["Mod+Alt+r"] }, platform: "mac", spec })).toBe("Reading mode (⌘⌥R)");
    expect(withShortcut("Reading mode", "pdf.reading", { registry, keymap: { "pdf.reading": [] }, platform: "mac", spec })).toBe("Reading mode");
    expect(withKeys("Find on this page", "Mod+f", "mac")).toBe("Find on this page (⌘F)");
    expect(withKeys("Reading mode", "Mod+Shift+r", "mac")).toBe("Reading mode (⌘⇧R)");
  });

  it("leave no shortcut typed into the PDF and web readers' hover texts", () => {
    for (const file of ["org.key.pdf/ui/PdfReader.tsx", "org.key.web/ui/WebPageReader.tsx", "org.key.web/ui/BrowserBar.tsx", "org.key.web/ui/WebSaveButton.tsx"]) {
      const typed = [...plugin(file).matchAll(/title=["{][^\n]*?\((?:[⇧⌥⌃]?⌘|⌘)[^)]*\)/g)].map((m) => m[0]);
      expect(typed, file).toEqual([]);
    }
  });
});
