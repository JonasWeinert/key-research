// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearLook,
  closeLook,
  entryOf,
  followLook,
  itemElementOf,
  listOf,
  lookActionsFor,
  lookState,
  lookTarget,
  openLook,
  registerLookActions,
  rowsOf,
  setLookCloser,
  stepIndex,
  toggleLook,
} from "./quick-look-model";

const note = (id: string) => entryOf({ kind: "note", id, title: id });

afterEach(() => {
  setLookCloser(undefined);
  clearLook();
  document.body.innerHTML = "";
});

describe("stepping", () => {
  it("moves within the list and stays at its ends", () => {
    expect(stepIndex(3, 0, 1)).toBe(1);
    expect(stepIndex(3, 2, 1)).toBe(2);
    expect(stepIndex(3, 0, -1)).toBe(0);
    expect(stepIndex(0, 0, 1)).toBe(-1);
    expect(stepIndex(3, -1, 1)).toBe(0);
    expect(stepIndex(3, -1, -1)).toBe(2);
  });
});

describe("what Space previews", () => {
  it("prefers the keyboard's row after keys and the pointer's after it moved", () => {
    expect(lookTarget({ focused: "row", pointed: "hover", selected: "sel", lastInput: "keys" })).toBe("row");
    expect(lookTarget({ pointed: "hover", selected: "sel", lastInput: "keys" })).toBe("sel");
    expect(lookTarget({ focused: "row", pointed: "hover", selected: "sel", lastInput: "pointer" })).toBe("hover");
    expect(lookTarget({ selected: "sel", lastInput: "pointer" })).toBe("sel");
    expect(lookTarget({ lastInput: "pointer" })).toBeUndefined();
  });
});

describe("the store", () => {
  it("toggles, follows the list and keeps one opening", () => {
    toggleLook({ entry: note("a") });
    const session = lookState()?.session;
    expect(lookState()?.entry.key).toBe("key://note/a");
    followLook(note("b"));
    expect(lookState()?.entry.key).toBe("key://note/b");
    expect(lookState()?.session).toBe(session);
    // Opening again while open replaces what it shows, as the same opening.
    openLook({ entry: note("c") });
    expect(lookState()?.session).toBe(session);
    toggleLook({ entry: note("d") });
    expect(lookState()).toBeUndefined();
    // Following does nothing when it is closed.
    followLook(note("e"));
    expect(lookState()).toBeUndefined();
    toggleLook({ entry: note("f") });
    expect(lookState()?.session).not.toBe(session);
  });

  it("closes through the panel's animation when it has one", () => {
    const closer = vi.fn(() => clearLook());
    openLook({ entry: note("a") });
    setLookCloser(closer);
    closeLook();
    expect(closer).toHaveBeenCalledOnce();
    expect(lookState()).toBeUndefined();
  });

  it("applies a view's new order even when the entry stays", () => {
    openLook({ entry: note("a"), entries: [note("a")] });
    followLook(note("a"), { entries: [note("a"), note("b")] });
    expect(lookState()?.entries).toHaveLength(2);
  });
});

describe("actions other features add", () => {
  it("lists them for the entries they apply to, and drops a failing provider", () => {
    const off = registerLookActions((entry) => (entry.work ? [{ id: "add", label: "Add to library", run: () => {} }] : []));
    const broken = registerLookActions(() => {
      throw Error("not ready");
    });
    expect(lookActionsFor({ key: "inbox:1", work: { title: "A work" } }, undefined).map((a) => a.id)).toEqual(["add"]);
    expect(lookActionsFor(note("a"), undefined)).toEqual([]);
    off();
    broken();
    expect(lookActionsFor({ key: "inbox:1", work: {} }, undefined)).toEqual([]);
  });
});

describe("rows in the window", () => {
  const visible = () => vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function (this: Element) {
    return (this.closest("[hidden]") ? [] : [{}]) as unknown as DOMRectList;
  });

  it("finds a list's rows in order, once each, without their own links or hidden rows", () => {
    const spy = visible();
    document.body.innerHTML = `
      <div role="listbox">
        <div class="row" data-item="key://source/a">A <button data-item="key://person/p">Palma</button></div>
        <div class="row" data-item="key://source/b">B</div>
        <div class="row" data-item="key://source/a">A again</div>
        <div hidden><div data-item="key://source/c">C</div></div>
        <div data-no-preview><div data-item="key://source/d">D</div></div>
      </div>`;
    const list = listOf(document.querySelector("[data-item='key://source/b']"))!;
    expect(list.getAttribute("role")).toBe("listbox");
    expect(rowsOf(list).map((el) => el.getAttribute("data-item"))).toEqual(["key://source/a", "key://source/b"]);
    spy.mockRestore();
  });

  it("finds the item of a focused tree row through its label", () => {
    document.body.innerHTML = `<div role="tree"><div role="treeitem" tabindex="0"><button data-item="key://note/n">Note</button></div></div>`;
    const row = document.querySelector("[role='treeitem']")!;
    expect(itemElementOf(row)?.getAttribute("data-item")).toBe("key://note/n");
    expect(itemElementOf(document.body)).toBeNull();
  });
});
