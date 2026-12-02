// @vitest-environment jsdom
// A linked file's "Open in…": the applications for the file (the kernel's os.files, through the
// shell's `fileOpenIn`) and opening it in the one chosen (moved from the shell's
// actions-shell-tail.test.tsx with the package).
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
const sent = vi.hoisted(() => [] as unknown[][]);
vi.mock("../../../apps/key-office/apps/key/src/renderer/actions-shell", () => ({
  shellUi: {
    fileOpenIn: async (...args: unknown[]) => {
      sent.push(["fileOpenIn", ...args]);
      return args.length > 1 ? undefined : { apps: [{ id: "default", title: "Preview" }, { id: "cursor", title: "Cursor" }], preferred: "default" };
    },
  },
}));
import OpenIn from "../ui/OpenIn";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); }); };

it("lists the applications for a file and opens it in the one chosen", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<OpenIn path="/w/notes.md" />)); await settle();
  const select = container.querySelector("select")!;
  expect([...select.options].map((option) => option.textContent)).toEqual(["Open in…", "Preview (preferred)", "Cursor"]);
  await act(async () => { select.value = "cursor"; select.dispatchEvent(new Event("change", { bubbles: true })); }); await settle();
  expect(sent).toEqual([["fileOpenIn", "/w/notes.md"], ["fileOpenIn", "/w/notes.md", "cursor"]]);
  expect(container.querySelector("[role=alert]")).toBeNull();
  await act(async () => root.unmount());
});
