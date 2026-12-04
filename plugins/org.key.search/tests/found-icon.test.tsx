import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FoundIcon, foundSiteIcon } from "../ui/search-sections";
import type { Found } from "../ui/unified-search";

const hash = "a".repeat(64);
const found = (over: Partial<Found>): Found => ({ kind: "source", id: "s1", title: "A page", group: "titles", sourceKind: "web", ...over }) as Found;

describe("result icons", () => {
  it("shows the site's icon for a link found by its title, and for a row bound to a source", () => {
    expect(foundSiteIcon(found({ siteIcon: { hash } }))).toEqual({ hash });
    expect(foundSiteIcon(found({ kind: "record", anchor: "row:r1", siteIcon: { hash } }))).toEqual({ hash });
    const html = renderToStaticMarkup(<FoundIcon found={found({ siteIcon: { hash, tone: "dark" } })} />);
    expect(html).toContain(`key-media://icons/${hash}-64.png#dark`);
  });

  it("keeps a highlight's icon and the type icon when no site icon is known", () => {
    expect(foundSiteIcon(found({ anchor: "highlight:h1", siteIcon: { hash } }))).toBeUndefined();
    const html = renderToStaticMarkup(<FoundIcon found={found({})} />);
    expect(html).not.toContain("key-media://");
    expect(html).toContain("<svg");
  });
});
