import { describe, expect, it } from "vitest";
import { parseOverleafLink } from "../ui/web-links";

describe("Overleaf project links", () => {
  it("open the project's own address", () => {
    expect(parseOverleafLink("https://www.overleaf.com/project/6ab3d6a96dcfe51bb1104979")).toEqual({ url: "https://www.overleaf.com/project/6ab3d6a96dcfe51bb1104979" });
    expect(parseOverleafLink(" overleaf.com/project/6AB3D6A96DCFE51BB1104979/detached?x=1 ")).toEqual({ url: "https://www.overleaf.com/project/6ab3d6a96dcfe51bb1104979" });
    expect(parseOverleafLink("6ab3d6a96dcfe51bb1104979")).toEqual({ url: "https://www.overleaf.com/project/6ab3d6a96dcfe51bb1104979" });
    expect(parseOverleafLink("https://www.overleaf.com/read/abcdefghjk")).toEqual({ url: "https://www.overleaf.com/read/abcdefghjk" });
    expect(parseOverleafLink("https://www.overleaf.com/1234567890abcdefgh/")).toEqual({ url: "https://www.overleaf.com/1234567890abcdefgh" });
  });
  it("say why other addresses aren't projects", () => {
    for (const input of ["", "https://example.org/project/6ab3d6a96dcfe51bb1104979", "https://www.overleaf.com/learn", "javascript:alert(1)", "https://overleaf.com.evil.org/project/6ab3d6a96dcfe51bb1104979"])
      expect(parseOverleafLink(input)).toHaveProperty("problem");
  });
});
