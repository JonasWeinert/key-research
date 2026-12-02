import { describe, expect, it } from "vitest";
import { fileByHost } from "./host-file";

describe("File pages in a host that manages files", () => {
  it("go to the host, which can hand one back", () => {
    const asked: string[] = [];
    expect(fileByHost({ host: {} }, "export")).toBe(false);
    const host = { file: ({ page }: { page: string }) => (asked.push(page), page !== "options") };
    expect(fileByHost({ host }, "export")).toBe(true);
    expect(fileByHost({ host }, "options")).toBe(false);
    expect(asked).toEqual(["export", "options"]);
    expect(fileByHost({ host: { file: () => { throw new Error("x"); } } }, "print")).toBe(false);
  });
});
