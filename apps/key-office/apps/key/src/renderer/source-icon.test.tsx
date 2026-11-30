// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, expect, it } from "vitest";
import { ContainerCell, SiteIcon, SourceIcon, iconUrl, venueIcon } from "./source-icon";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div");
document.body.appendChild(host);
const root = createRoot(host);
afterEach(async () => {
  await act(async () => root.render(null));
});
const hash = (c: string) => c.repeat(64);
const render = (node: React.ReactNode) => act(async () => root.render(<>{node}</>));

it("shows the site icon lazily from the shared store, sized for the display", async () => {
  await render(<SourceIcon source={{ kind: "web", siteIcon: { hash: hash("a"), tone: "plain" } }} size={15} />);
  const img = host.querySelector("img")!;
  expect(img.getAttribute("loading")).toBe("lazy");
  expect(img.getAttribute("decoding")).toBe("async");
  expect(img.getAttribute("src")).toBe(`key-media://icons/${hash("a")}-64.png`);
  expect(host.querySelector(".kx-row-kind")!.hasAttribute("data-site-icon")).toBe(true);
  expect(host.querySelector("svg")).toBeNull();
  // Large or dense displays use the 128 px file.
  expect(iconUrl({ hash: hash("a") }, 48, 2)).toBe(`key-media://icons/${hash("a")}.png`);
});

it("falls back to the type icon without an icon, with a malformed one, and after a failed load", async () => {
  await render(<SourceIcon source={{ kind: "pdf" }} typeIconName="doc" />);
  expect(host.querySelector("img")).toBeNull();
  expect(host.querySelector("svg")).not.toBeNull();
  expect(host.querySelector(".kx-row-kind")!.hasAttribute("data-site-icon")).toBe(false);
  await render(<SourceIcon source={{ kind: "web", siteIcon: { hash: "../../etc/passwd" } }} />);
  expect(host.querySelector("img")).toBeNull();
  const missing = { kind: "web", siteIcon: { hash: hash("b") } };
  await render(<SourceIcon source={missing} />);
  await act(async () => host.querySelector("img")!.dispatchEvent(new Event("error")));
  expect(host.querySelector("img")).toBeNull();
  expect(host.querySelector("svg")).not.toBeNull();
  // A file known to be missing is not requested again elsewhere in the session.
  await render(<SiteIcon icon={missing.siteIcon} fallback={<span className="fallback" />} />);
  expect(host.querySelector("img")).toBeNull();
  expect(host.querySelector(".fallback")).not.toBeNull();
});

it("marks dark and light glyphs for a legibility tile, and only those", async () => {
  await render(
    <>
      <SiteIcon icon={{ hash: hash("c"), tone: "dark" }} />
      <SiteIcon icon={{ hash: hash("d"), tone: "light" }} />
      <SiteIcon icon={{ hash: hash("e"), tone: "plain" }} />
    </>,
  );
  const tones = [...host.querySelectorAll("img")].map((i) => [i.dataset.tone, i.getAttribute("src")!.split("#")[1]]);
  expect(tones).toEqual([["dark", "dark"], ["light", "light"], ["plain", undefined]]);
  // The tile colours are theme tokens: transparent where the glyph already reads.
  const css = readFileSync(resolve(__dirname, "source-icon.css"), "utf8");
  expect(css).toMatch(/\[data-tone="dark"\][\s\S]*?background: var\(--kx-icon-tile-dark-glyph\)/);
  expect(css).toMatch(/\[data-tone="light"\][\s\S]*?background: var\(--kx-icon-tile-light-glyph\)/);
  const tokens = readFileSync(resolve(__dirname, "native.css"), "utf8");
  expect(tokens.match(/--kx-icon-tile-dark-glyph:/g)).toHaveLength(3);
  expect(tokens).toMatch(/:root \{[\s\S]*?--kx-icon-tile-dark-glyph: transparent;/);
  expect(tokens).toMatch(/:root\[data-theme="dark"\] \{[\s\S]*?--kx-icon-tile-light-glyph: transparent;/);
});

it("puts the journal's icon beside its name, falling back to the publisher's", async () => {
  const journal = { hash: hash("1") }, publisher = { hash: hash("2") };
  expect(venueIcon({ containerIcon: journal, publisherIcon: publisher })).toBe(journal);
  expect(venueIcon({ publisherIcon: publisher })).toBe(publisher);
  expect(venueIcon({ containerIcon: journal, publisherIcon: publisher }, "publisher")).toBe(publisher);
  await render(<ContainerCell source={{ publisherIcon: publisher }} text="Nature" />);
  expect(host.querySelector(".kx-venue-cell img")!.getAttribute("src")).toContain(hash("2"));
  expect(host.textContent).toBe("Nature");
  await render(<ContainerCell source={{}} text="Cognition" />);
  expect(host.querySelector("img")).toBeNull();
  expect(host.textContent).toBe("Cognition");
  await render(<ContainerCell source={{ containerIcon: journal }} text="" />);
  expect(host.innerHTML).toBe("");
});
