// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { EditorView } from "@codemirror/view";
import { SearchQuery, setSearchQuery, replaceAll } from "@codemirror/search";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ConnectedTextFile from "../ui/ConnectedTextFile";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { actionHost, FILE_ROUTES } from "../../../apps/key-office/apps/key/src/renderer/test-action-host";
vi.mock("../ui/TerminalPane", () => ({ default: () => <div data-terminal /> }));
vi.mock("../../../apps/key-office/apps/key/src/renderer/library-api", () => ({ bridge: () => (window as unknown as { key: unknown }).key }));
// Item 13: the same fake host answers the legacy commands and their typed actions.
const typed = (invoke: unknown) => { const host = actionHost(invoke as Invoke, FILE_ROUTES); host.install(); return host.invoke; };
let element: HTMLDivElement; let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  element = document.createElement("div"); document.body.append(element); root = createRoot(element);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});
afterEach(async () => { await act(async () => root.unmount()); element.remove(); vi.unstubAllGlobals(); });
const revision = { size: 12, modified: "1", changed: "1", identity: "file", hash: "old" };
it("edits actual CodeMirror state, searches/replaces and preserves mixed disk newlines", async () => {
  const saved: string[] = []; let conflict = false;
  const invoke = vi.fn(async (command: string, args: Record<string, unknown> = {}) => {
    if (command === "file_text_read") return { text: "one\r\ntwo\nthree\rfour", revision, encoding: "utf8", editable: true, complete: true, offset: 0, nextOffset: 19 };
    if (command === "file_text_save") { if (conflict) throw Error("The file was changed in another app."); saved.push(String(args.text)); return revision; }
    throw Error(command);
  });
  await act(async () => (typed(invoke), root.render(<React.StrictMode><ConnectedTextFile workspaceId="w" id="f" name="data.txt" onBinary={() => { throw Error("Not binary"); }} /></React.StrictMode>)));
  const view = EditorView.findFromDOM(element.querySelector(".cm-editor") as HTMLElement)!;
  await act(async () => view.dispatch({ changes: { from: 0, to: 3, insert: "ONE" } }));
  expect(saved[0]).toBe("ONE\r\ntwo\nthree\rfour");
  await act(async () => (Array.from(element.querySelectorAll("button")).find((b) => b.textContent === "Find and replace")!).click());
  expect(element.querySelector('.cm-search input[name="search"]')).not.toBeNull();
  await act(async () => { view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: "two", replace: "TWO" })) }); replaceAll(view); });
  expect(saved.at(-1)).toBe("ONE\r\nTWO\nthree\rfour");
  conflict = true;
  await act(async () => view.dispatch({ changes: { from: 0, insert: "unsaved " } }));
  expect(element.querySelector('[role="alert"]')?.textContent).toContain("changed in another app");
  expect(view.state.doc.toString()).toContain("unsaved ONE");
  expect(view.contentDOM.getAttribute("contenteditable")).toBe("false");
});
it("offers formatted Markdown without dropping the source view", async () => {
  const invoke = vi.fn(async (command: string) => command === "file_run_plan" ? { supported: false, plan: null, environments: [], refreshing: false } : ({ text: "# Title", revision, encoding: "utf8", editable: true, complete: true, offset: 0, nextOffset: 7 }));
  await act(async () => (typed(invoke), root.render(<ConnectedTextFile workspaceId="w" id="m" name="note.md" onBinary={() => {}} formatted={(text) => <div data-formatted>{text}</div>} />)));
  await act(async () => (Array.from(element.querySelectorAll("button")).find((b) => b.textContent === "Formatted")!).click());
  expect(element.querySelector("[data-formatted]")?.textContent).toBe("# Title");
  await act(async () => (Array.from(element.querySelectorAll("button")).find((b) => b.textContent === "Source")!).click());
  expect(element.querySelector(".cm-editor")).not.toBeNull();
});

it("runs the saved file with its chosen environment and owns the PTY until the file closes", async () => {
  const calls: string[] = [], plan = { environment: { id: "venv", title: "Project .venv" }, argv: ["python", "script.py"] };
  const invoke = vi.fn(async (command: string, args: Record<string, unknown> = {}) => {
    if (command === "file_text_read") return { text: "print(1)", revision, encoding: "utf8", editable: true, complete: true, offset: 0, nextOffset: 8 };
    if (command === "file_run_plan") return { supported: true, plan, environments: [plan.environment], refreshing: false };
    if (command === "file_text_save") { calls.push("save"); return revision; }
    if (command === "file_run") { calls.push("run:" + args.environmentId); return { session: 9, plan }; }
  });
  await act(async () => (typed(invoke), root.render(<ConnectedTextFile workspaceId="w" id="python" name="script.py" onBinary={() => {}} />)));
  const view = EditorView.findFromDOM(element.querySelector(".cm-editor") as HTMLElement)!;
  await act(async () => view.dispatch({ changes: { from: 6, to: 7, insert: "2" } }));
  await act(async () => element.querySelector<HTMLButtonElement>('[aria-label="Run file"]')!.click());
  expect(calls).toEqual(["save", "run:venv"]);
  await act(async () => root.render(null));
  expect(invoke).toHaveBeenCalledWith("file_terminal_close", { session: 9 }, "w");
});
it("shows a CSV file as a table read for its current revision", async () => {
  const invoke = vi.fn(async (command: string, args: Record<string, unknown> = {}) => {
    if (command === "file_text_read") return { text: 'name,value\n"Quoted, name",12\n', revision, encoding: "utf8", editable: true, complete: true, offset: 0, nextOffset: 28 };
    if (command === "file_run_plan") return { supported: false, plan: null, environments: [], refreshing: false };
    if (command === "file_table_read") return { rows: [["name", "value"], ["Quoted, name", "12"]], columns: 2, truncated: false, args };
    throw Error(command);
  });
  await act(async () => (typed(invoke), root.render(<ConnectedTextFile workspaceId="w" id="csv" name="results.csv" onBinary={() => {}} />)));
  await act(async () => (Array.from(element.querySelectorAll("button")).find((b) => b.textContent === "Table")!).click());
  expect(invoke).toHaveBeenCalledWith("file_table_read", { id: "csv", delimiter: "csv" }, "w");
  expect(element.querySelector("table")?.textContent).toContain("Quoted, name");
});
