import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: {}, session: {} }));
const { mayReadClipboard, pagePermitted } = await import("./profile");

describe("browser profile permissions", () => {
  it("lets Google Docs and Overleaf read the clipboard", () => {
    expect(pagePermitted("clipboard-read", "https://docs.google.com/document/d/x/edit")).toBe(true);
    expect(pagePermitted("clipboard-read", "https://www.overleaf.com/project/abc")).toBe(true);
    expect(pagePermitted("clipboard-read", "https://overleaf.com")).toBe(true);
  });
  it("refuses clipboard reads elsewhere, over http, and on look-alike hosts", () => {
    expect(mayReadClipboard("https://example.com")).toBe(false);
    expect(mayReadClipboard("http://docs.google.com/")).toBe(false);
    expect(mayReadClipboard("https://evil-overleaf.com/")).toBe(false);
    expect(mayReadClipboard("https://docs.google.com.evil.test/")).toBe(false);
    expect(mayReadClipboard(undefined)).toBe(false);
  });
  it("keeps the fixed set for every page and refuses the rest", () => {
    expect(pagePermitted("clipboard-sanitized-write", "https://example.com")).toBe(true);
    expect(pagePermitted("media", "https://docs.google.com/")).toBe(false);
  });
});
