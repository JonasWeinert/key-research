import { describe, expect, it } from "vitest";
import { fileSteps, hasFile } from "./insert-files";

describe("commands that take a file", () => {
  it("knows when the params already name one", () => {
    expect(hasFile({ path: "/a.png" })).toBe(true);
    expect(hasFile({ data: "iVBOR", name: "a.png" })).toBe(true);
    expect(hasFile({})).toBe(false);
    expect(hasFile(undefined)).toBe(false);
    expect(hasFile({ path: "" })).toBe(false);
  });

  it("puts each picked file on the command's params", () => {
    expect(fileSteps("insert.picture", { rect: [0, 0, 10, 10] }, [{ path: "/a.png", name: "a.png" }, { data: "QQ==", name: "b.png" }])).toEqual([
      ["insert.picture", { rect: [0, 0, 10, 10], path: "/a.png", name: "a.png" }],
      ["insert.picture", { rect: [0, 0, 10, 10], data: "QQ==", name: "b.png" }],
    ]);
  });
});
