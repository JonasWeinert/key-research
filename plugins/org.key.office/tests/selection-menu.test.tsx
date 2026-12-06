// @vitest-environment jsdom
// F4b, DOCX part: the editor's mini toolbar draws Key's `text/selection` entries for the selected
// text (as the readers and the note bubble do), beside its own formatting buttons, and runs them
// with the text and the document they were selected in.
import { act, useMemo } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { EditorContext, EditorController, docxRegistry } from "@key/docx-ui/state/editor";
import { RibbonOverlays } from "@key/docx-ui/ribbon";
import type { HostIntegration } from "@key/office-kit/host/integration";
import { contributeMenu, useTextSelectionMenu, type TextSelectionContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import { documentSelection } from "../ui/integration";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

it("shows a text/selection entry for a DOCX selection and runs it with the selected text", async () => {
  const run = vi.fn();
  const off = contributeMenu<TextSelectionContext>("org.key.search", { menu: "text/selection", action: "test.look", title: "Look up", when: "text.surface == 'document'" }, { run, shortcut: false });
  // The tab's hook as ui/integration.ts gives it (the rest of the integration needs the library).
  const tab = { workspaceId: "w", viewId: "v1", format: "docx" as const, path: () => "/docs/paper.docx" };
  const host: HostIntegration = { useSelectionMenu: (text) => useTextSelectionMenu(useMemo(() => documentSelection(tab, text), [text])) };
  const client = { run: async () => ({}), call: async () => ({ result: null }), onEvent: () => () => {} } as never;
  const editor = new EditorController(
    client,
    host,
    { doc: 1, title: "Paper", pages: [{ w: 612, h: 792 }], patch: { doc: 1, rev: 1, dirty: false, selection: { collapsed: false, text: "working memory", rects: [], caret: null }, format: {}, commands: {} } as never },
    docxRegistry,
  );
  const el = document.body.appendChild(document.createElement("div"));
  root = createRoot(el);
  act(() =>
    root!.render(
      <EditorContext.Provider value={editor}>
        <RibbonOverlays />
      </EditorContext.Provider>,
    ),
  );
  // A right-click on the selection: the context menu with the mini toolbar above it.
  await act(async () => editor.openContextMenu({ clientX: 40, clientY: 60, hover: null, at: null }));
  const toolbar = document.querySelector<HTMLElement>(".kr-mini")!;
  expect(toolbar).not.toBeNull();
  // The editor's own buttons stay.
  expect(toolbar.querySelector('[data-cmd="format.bold"]')).not.toBeNull();
  const look = [...toolbar.querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="Selection"] button')].find((b) => b.textContent === "Look up");
  expect(look).toBeDefined();
  await act(async () => look!.click());
  expect(run).toHaveBeenCalledWith({ text: "working memory", surface: "document", workspaceId: "w", anchor: { kind: "docx", viewId: "v1", path: "/docs/paper.docx" } });
  // Running it closes the menu and the toolbar.
  expect(editor.state.contextMenu).toBeNull();
  off();
});
