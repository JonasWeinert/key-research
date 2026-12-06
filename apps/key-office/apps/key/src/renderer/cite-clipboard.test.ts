// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { CITE_MIME, citeClipboard, citeLinks, readCite, type CitePayload } from "./cite-clipboard";

const payload: CitePayload = { v: 1, workspaceId: "w1", items: [{ sourceId: "s1", locator: "4" }, { sourceId: "s2" }], mode: "in-text" };
const transfer = (data: Record<string, string>) => ({ getData: (type: string) => data[type] ?? "" });

describe("citations on the clipboard (V7)", () => {
  it("carry the works in the HTML, so a paste in Key finds them when custom types are dropped", () => {
    const out = citeClipboard(payload, { text: "(Palma, 2022, p. 4)", html: "<a href=\"https://x\">(Palma, 2022, p. 4)</a>", rtf: "{\\rtf1}" });
    expect(out.text).toBe("(Palma, 2022, p. 4)");
    expect(out.rtf).toBe("{\\rtf1}");
    expect(readCite(transfer({ "text/html": out.html }), "w1")).toEqual(payload);
    expect(readCite(transfer({ [CITE_MIME]: JSON.stringify(payload) }), "w1")).toEqual(payload);
  });

  it("paste as text in another workspace, and ignore anything else", () => {
    const { html } = citeClipboard(payload, { text: "(Palma, 2022)" });
    expect(readCite(transfer({ "text/html": html }), "w2")).toBeNull();
    expect(readCite(transfer({ "text/html": "<p>plain</p>", "text/plain": "plain" }), "w1")).toBeNull();
    expect(readCite(transfer({ [CITE_MIME]: JSON.stringify({ v: 1, items: [] }) }))).toBeNull();
  });

  it("add each cited work to a database cell's links once", () => {
    expect(citeLinks([{ kind: "source", id: "s1" }, { kind: "note", id: "n1" }], payload)).toEqual([
      { kind: "source", id: "s1" }, { kind: "note", id: "n1" }, { kind: "source", id: "s2" },
    ]);
  });
});
