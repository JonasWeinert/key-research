import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ItemDetail, WorkDetail, previewPath } from "../ui/item-detail";
import type { ItemInfo } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import type { Source } from "../../../apps/key-office/apps/key/src/renderer/library-api";

const source = {
  id: "s1",
  kind: "pdf",
  itemType: "article-journal",
  title: "Interaction effects in field trials",
  creators: [
    { given: "Marco", family: "Palma" },
    { given: "Shahid", family: "Huseynov" },
  ],
  year: 2022,
  containerTitle: "Journal of Field Studies",
  volume: "4",
  pages: "1-20",
  doi: "10.5555/ql.1",
  abstract: "We estimate how interventions interact.",
  tags: ["trials"],
  filePath: "/tmp/a.pdf",
  noteCount: 1,
  annotationCount: 2,
} as unknown as Source;
const info: ItemInfo = { item: { kind: "source", id: "s1" }, title: source.title!, kindLabel: "PDF", icon: "filePdf", subtitle: "Palma & Huseynov · 2022", summary: source.abstract, source, exists: true };
const shell = { invoke: (async () => null) as never, workspaceId: "w" };

describe("one item's details", () => {
  it("shows a source's full byline, where it was published, its DOI, tags, abstract and first page", () => {
    const html = renderToStaticMarkup(<ItemDetail item={info.item} info={info} size="look" actions={<button>Open</button>} {...shell} />);
    expect(html).toContain("Marco Palma, Shahid Huseynov");
    expect(html).toContain("Journal of Field Studies · vol. 4 · pp. 1-20");
    expect(html).toContain("10.5555/ql.1");
    expect(html).toContain("trials");
    expect(html).toContain("2 highlights · 1 note");
    expect(html).toContain("We estimate how interventions interact.");
    expect(html).toContain('class="kx-detail-page"');
    expect(html.indexOf("<button>Open</button>")).toBeLessThan(html.indexOf("kx-detail-body"));
  });

  it("draws a skeleton with the known title while it reads", () => {
    const html = renderToStaticMarkup(<ItemDetail item={{ kind: "source", id: "s1", title: "Known title" }} size="pane" {...shell} />);
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("Known title");
  });

  it("shows a work the library does not hold", () => {
    const html = renderToStaticMarkup(<WorkDetail work={{ title: "A new work", authors: ["Ada Okafor"], year: 2024, venue: "Nature", abstract: "Bednets.", kindLabel: "Inbox item" }} />);
    expect(html).toContain("Inbox item");
    expect(html).toContain("Ada Okafor");
    expect(html).toContain("Nature");
    expect(html).toContain("Bednets.");
  });

  it("previews a file's first page, not a web page's or a highlight's", () => {
    expect(previewPath(info)).toBe("/tmp/a.pdf");
    expect(previewPath({ ...info, source: { ...source, kind: "web" } as Source })).toBeUndefined();
    expect(previewPath({ ...info, item: { kind: "source", id: "s1", anchor: "highlight:h" } })).toBeUndefined();
    expect(previewPath({ ...info, source: undefined, file: { path: "/tmp/b.docx", kind: "document", folder: "F", missing: false } })).toBe("/tmp/b.docx");
    expect(previewPath({ ...info, source: undefined, file: { path: "/tmp/b.md", kind: "markdown", folder: "F", missing: false } })).toBeUndefined();
  });
});
