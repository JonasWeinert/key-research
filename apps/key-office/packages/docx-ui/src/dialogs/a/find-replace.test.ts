import { describe, expect, it } from "vitest";
import { gotoPage } from "./find-replace";

describe("Go To page box", () => {
  it("reads pages and relative moves as egui does", () => {
    expect(gotoPage("")).toEqual({ pageBy: 1 });
    expect(gotoPage("+2")).toEqual({ pageBy: 2 });
    expect(gotoPage("-1")).toEqual({ pageBy: -1 });
    expect(gotoPage("−3")).toEqual({ pageBy: -3 });
    expect(gotoPage("7")).toEqual({ page: 7 });
    expect(gotoPage("0")).toBeNull();
    expect(gotoPage("x")).toBeNull();
  });
});
