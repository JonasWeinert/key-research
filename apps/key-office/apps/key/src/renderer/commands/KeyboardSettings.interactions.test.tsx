// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import KeyboardSettings from "./KeyboardSettings";
import { CommandRegistry } from "./registry";
import type { KeyboardSettings as Preferences } from "../../shared/keyboard-settings";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
afterEach(async () => { await act(async () => root.render(null)); });
it("keeps immediate JSON edits after opening and reports invalid drafts without saving", async () => {
  const registry = new CommandRegistry(); registry.register({ id: "search", title: "Search", category: "Find", keys: { mac: ["Mod+f"] }, run() {} });
  let current: Preferences = { keymap: {}, vim: false };
  function Harness() { const [prefs, update] = useState(current); return <KeyboardSettings registry={registry} keyboard={prefs} platform="mac" onChange={next => { current = next; update(next); }} />; }
  await act(async () => root.render(<Harness />));
  await act(async () => { host.querySelector("summary")!.click(); });
  await act(async () => {
    const textarea = host.querySelector("textarea")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, "{");
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  await act(async () => { [...host.querySelectorAll("button")].find(button => button.textContent === "Apply keymap")!.click(); });
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("not valid JSON");
  expect(current.keymap).toEqual({});
});
it("records keys, cancels with Escape and resets a command through the real controls", async () => {
  const recording = vi.fn();
  const keyWindow = window as unknown as { key?: { keyboardRecording: (recording: boolean) => void } };
  keyWindow.key = { keyboardRecording: recording };
  const registry = new CommandRegistry(); registry.register({ id: "search", title: "Search", category: "Find", keys: { mac: ["Mod+f"] }, run() {} });
  function Harness() { const [prefs, update] = useState<Preferences>({ keymap: {}, vim: false }); return <KeyboardSettings registry={registry} keyboard={prefs} platform="mac" onChange={update} />; }
  await act(async () => root.render(<Harness />));
  const remap = () => host.querySelector<HTMLButtonElement>('[aria-label="Remap Search"]')!;
  await act(async () => remap().click());
  await act(async () => { remap().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(remap().textContent).toBe("⌘F");
  await act(async () => remap().click());
  await act(async () => { remap().dispatchEvent(new KeyboardEvent("keydown", { key: "j", metaKey: true, bubbles: true, cancelable: true })); });
  expect(remap().textContent).toBe("⌘J");
  expect(recording.mock.calls.map(call => call[0])).toEqual([true, false, true, false]);
  await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="Reset Search"]')!.click(); });
  expect(remap().textContent).toBe("⌘F");
  delete keyWindow.key;
});
