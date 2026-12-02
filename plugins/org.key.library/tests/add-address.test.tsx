// @vitest-environment jsdom
// The library's add-by-address sheet: it adds a web page (or, with Media on, an image or video)
// by its address into the current collection, whether Media is on or off; Media's seam only adds
// its wording for images and video.
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
vi.mock("../../../apps/key-office/apps/key/src/renderer/GlobalDrawer", () => ({ GlobalDrawer: ({ children }: { children: React.ReactNode }) => children }));
import { AddAddress } from "../ui/AddAddress";
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { typedHost, MEDIA_ROUTES } from "../../../apps/key-office/apps/key/src/renderer/test-action-host";

let withdraw: (() => void) | undefined;
afterEach(() => { withdraw?.(); withdraw = undefined; });

async function addAddress(button: string, url: string) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const added = { id: "n", kind: "video", title: "Talk" };
  const invoke = vi.fn(async (command: string) => { if (command === "store_source_import_url") return added; throw new Error(command); });
  typedHost(invoke, MEDIA_ROUTES);
  const onAdded = vi.fn();
  const el = document.createElement("div"), root = createRoot(el);
  document.body.append(el);
  await act(async () => root.render(<AddAddress workspaceId="w" collectionId="c1" onAdded={onAdded}/>));
  await act(async () => [...el.querySelectorAll("button")].find(b => b.textContent === button)!.click());
  const heading = el.querySelector("h2")?.textContent, hint = el.querySelector("header p")?.textContent;
  const input = el.querySelector<HTMLInputElement>('input[type="url"]')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, url); input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { el.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(invoke).toHaveBeenCalledWith("store_source_import_url", { url, collectionId: "c1" }, "w");
  expect(onAdded).toHaveBeenCalledWith(added);
  await act(async () => root.unmount());
  el.remove();
  return { heading, hint };
}

it("adds a web or media address into the current collection with Media on", async () => {
  withdraw = provideSeam("org.key.media", "org.key.media.sources", { address: { label: "Add web or media…", title: "Add web or media", hint: "A web page, image or video address, including YouTube and Vimeo." } });
  expect(await addAddress("Add web or media…", "https://video.test/talk")).toEqual({ heading: "Add web or media", hint: "A web page, image or video address, including YouTube and Vimeo." });
});

it("still adds a web page by its address with Media off", async () => {
  expect(await addAddress("Add web page…", "https://example.test/article")).toEqual({ heading: "Add web page", hint: "A web page address." });
});
