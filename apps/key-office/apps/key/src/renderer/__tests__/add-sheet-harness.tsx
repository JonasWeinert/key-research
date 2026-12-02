// The Add sheet's test harness (AddSheet.test.tsx and the reference managers' package tests):
// a mocked host and bridge, rendering, typing, pasting and dropping. Imported by tests only.
import { actionHost, ITEM13_ROUTES, TEST_WINDOW_ID } from "../test-action-host";
import { afterEach, beforeEach, expect, vi } from "vitest";
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AddSheetBody } from "../../../../../../../plugins/org.key.library/ui/AddSheet";


(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// The design system is compiled with the classic JSX runtime under vitest.
(globalThis as { React?: typeof React }).React = React;

export type Args = Record<string, unknown>;
export type Handler = (args: Args) => unknown;

/** The host's reading of pasted text, near enough for these tests (key-store's read_identifiers). */
export function readIdentifiers(text: string) {
  const one = (piece: string) => {
    const p = piece.trim();
    let m: RegExpMatchArray | null;
    if ((m = p.match(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)?(10\.\d{4,9}\/\S+)$/i))) return { kind: "doi", value: m[1].toLowerCase() };
    if ((m = p.match(/^PMID:?\s*(\d{4,9})$/i))) return { kind: "pmid", value: m[1] };
    if ((m = p.match(/^(PMC\d{4,9})$/i))) return { kind: "pmcid", value: m[1].toUpperCase() };
    if ((m = p.match(/^arxiv:\s*(\d{4}\.\d{4,5})$/i))) return { kind: "arxiv", value: m[1] };
    if ((m = p.match(/^(?:ISBN:?\s*)?(97[89][\d-]{10,14})$/i))) return { kind: "isbn", value: m[1].replace(/-/g, "") };
    return null;
  };
  const out: { text: string; identifier: { kind: string; value: string } | null }[] = [];
  for (const piece of text.split(/[\n\r,;\t]+/).map((p) => p.trim()).filter(Boolean)) {
    const whole = one(piece);
    if (whole) {
      out.push({ text: whole.value, identifier: whole });
      continue;
    }
    const words = piece.split(/\s+/);
    if (words.length > 1 && words.every((w) => one(w))) for (const w of words) out.push({ text: one(w)!.value, identifier: one(w) });
    else out.push({ text: piece, identifier: null });
  }
  return out;
}

export const OUTCOMES: Record<string, Args> = {
  "10.1000/found": { status: "added", sourceId: "s1", title: "A found paper", pdf: true },
  "10.1000/mine": { status: "exists", sourceId: "s0", title: "Mine already" },
  "PMID 33599681": { status: "notFound", message: "No record of it was found" },
};

export let root: Root | undefined;
export let host: HTMLElement | undefined;
export let calls: [string, Args][] = [];
export const bridge = {
  // Dialogs and Key Sync are ui.* actions naming this window (they reach these mocks, test-action-host).
  actionWindowId: vi.fn(() => TEST_WINDOW_ID),
  importPaths: vi.fn(async (_ws: string, paths: string[]) => paths.map((p, i) => ({ id: `new${i}`, title: p }))),
  pathForFile: vi.fn((file: File) => (file as unknown as { path: string }).path),
  choosePath: vi.fn(async (): Promise<string | null> => null),
  appSettings: vi.fn(async () => ({ settings: {}, info: { zoteroFound: true, zoteroDir: "/Users/someone/Zotero" } })),
};

export function invokeWith(extra: Record<string, Handler> = {}) {
  const handlers: Record<string, Handler> = {
    web_read_identifiers: ({ text }) => readIdentifiers(String(text)),
    web_add_identifiers: ({ text }) => [{ text, ...(OUTCOMES[String(text)] ?? { status: "notFound" }) }],
    scholarly_lookup_resource: () => ({ doi: null }),
    store_source: ({ id }) => ({ id, title: "A found paper" }),
    store_collections: () => [{ id: "c1", parentId: null, name: "Thesis", position: 0, sourceCount: 3 }],
    store_zotero_plugin_status: () => ({ configured: false, paused: false }),
    store_zotero_status: () => ({}),
    // Dropped files become sources through library.import.files (the old preload importPaths).
    store_import_files: ({ paths }) => (paths as string[]).map((p, i) => ({ id: `new${i}`, title: p })),
    ...extra,
  };
  const answer = async (command: string, args: Args = {}) => {
    calls.push([command, args]);
    const handler = handlers[command];
    if (!handler) throw Error(`Unknown command ${command}`);
    return handler(args);
  };
  // Item 13: typed actions reach the same handlers.
  (window as unknown as { key: Record<string, unknown> }).key = { ...bridge, action: actionHost(answer as never, ITEM13_ROUTES).action };
  return answer;
}

export const settle = (ms = 0) => act(() => new Promise((r) => setTimeout(r, ms)));
export async function render(element: React.ReactElement) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(element));
  await settle();
  return host;
}
export const props = { workspaceId: "w1", onClose: vi.fn(), onAdded: vi.fn(), onChanged: vi.fn(), onBlank: vi.fn() };
export const sheet = (invoke: ReturnType<typeof invokeWith>, more: Partial<React.ComponentProps<typeof AddSheetBody>> = {}) => render(<AddSheetBody invoke={invoke as never} {...props} {...more} />);

export const field = () => host!.querySelector<HTMLTextAreaElement>('textarea[aria-label="Identifiers"]')!;
export const tokens = () => [...host!.querySelectorAll<HTMLElement>(".kx-add-token")].map((t) => `${t.querySelector(".kx-token-scope")!.textContent} ${t.querySelector(".kx-token-value")!.textContent}`);
export const button = (name: string | RegExp, within: ParentNode = host!) => [...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => (typeof name === "string" ? b.textContent!.trim() === name : name.test(b.textContent!.trim())));
export const click = async (element: Element | null | undefined) => {
  expect(element).toBeTruthy();
  await act(async () => (element as HTMLElement).click());
  await settle();
};
export async function paste(text: string) {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: { getData: () => text } });
  await act(async () => void field().dispatchEvent(event));
  await settle();
}
export async function type(text: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(field(), text);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}
export async function press(key: string) {
  await act(async () => void field().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
  await settle(20);
}
export async function drop(paths: string[], target: Element = host!.querySelector(".kx-add-sheet")!, links = "") {
  const event = new Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", {
    value: { types: paths.length ? ["Files"] : ["text/uri-list"], files: paths.map((path) => ({ path, name: path.split("/").pop() })), getData: (type: string) => (type === "text/uri-list" ? links : "") },
  });
  await act(async () => void target.dispatchEvent(event));
  await settle(20);
}

beforeEach(() => {
  calls = [];
  (window as unknown as { key: typeof bridge }).key = bridge;
  for (const f of [...Object.values(bridge), props.onClose, props.onAdded, props.onChanged, props.onBlank]) f.mockClear();
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

