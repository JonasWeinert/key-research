import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { chromiumProfile, downloadsPdfs, firefoxDownloads } from "../main/pdf-setting";

let home: string;
const chrome = { id: "chrome", kind: "chrome" as const };
const firefox = { id: "firefox", kind: "firefox" as const };
const profile = async (browser: string, name: string, files: Record<string, unknown>) => {
  const dir = join(home, "Library", "Application Support", browser, name);
  await mkdir(dir, { recursive: true });
  for (const [file, value] of Object.entries(files)) await writeFile(join(dir, file), typeof value === "string" ? value : JSON.stringify(value));
};
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "key-pdf-setting-"));
});
afterEach(() => rm(home, { recursive: true, force: true }));

describe("the browser's Download PDFs setting", () => {
  it("reads a Chromium profile's preference and whether Key's extension is there", () => {
    expect(chromiumProfile({ plugins: { always_open_pdf_externally: true } }, undefined)).toEqual({ downloads: true, hasExtension: false });
    expect(chromiumProfile({ plugins: { always_open_pdf_externally: false } }, { extensions: { settings: { abc: { path: "/Applications/Key.app/Contents/Resources/browser-extension/chrome" } } } })).toEqual({ downloads: false, hasExtension: true });
    expect(chromiumProfile({}, undefined)).toEqual({ downloads: false, hasExtension: false });
  });
  it("reads Firefox's PDF handler and its viewer switch", () => {
    expect(firefoxDownloads({ mimeTypes: { "application/pdf": { action: 0 } } }, "")).toBe(true);
    expect(firefoxDownloads({ mimeTypes: { "application/pdf": { action: 3 } } }, "")).toBe(false);
    expect(firefoxDownloads({ mimeTypes: { "application/pdf": { action: 0, ask: true } } }, "")).toBe(false);
    expect(firefoxDownloads(undefined, 'user_pref("pdfjs.disabled", true);')).toBe(true);
    expect(firefoxDownloads(undefined, "")).toBe(false);
  });
  it("goes by the profile that has Key's extension, else by any", async () => {
    expect(await downloadsPdfs(chrome, home)).toBeUndefined();
    await profile("Google/Chrome", "Default", { Preferences: { plugins: { always_open_pdf_externally: true } } });
    await profile("Google/Chrome", "Profile 1", { Preferences: { plugins: {} } });
    expect(await downloadsPdfs(chrome, home)).toBe(true);
    // Key's extension is in the profile that shows PDFs: the other profile's setting is not Key's concern.
    await profile("Google/Chrome", "Profile 1", { Preferences: { plugins: {} }, "Secure Preferences": { extensions: { settings: { abc: { path: "/x/key-browser/dist/chrome" } } } } });
    expect(await downloadsPdfs(chrome, home)).toBe(false);
    await profile("Google/Chrome", "Profile 1", { Preferences: { plugins: { always_open_pdf_externally: true } } });
    expect(await downloadsPdfs(chrome, home)).toBe(true);
  });
  it("answers for Firefox, and nothing for a browser it cannot read", async () => {
    expect(await downloadsPdfs(firefox, home)).toBeUndefined();
    await profile("Firefox/Profiles", "abc.default", { "handlers.json": { mimeTypes: { "application/pdf": { action: 0 } } } });
    expect(await downloadsPdfs(firefox, home)).toBe(true);
    expect(await downloadsPdfs({ id: "safari", kind: "chrome" }, home)).toBeUndefined();
  });
});
