import { describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

vi.mock("electron", () => ({ app: {}, dialog: {}, ipcMain: {}, session: {}, shell: {}, webContents: {} }));
const { returnTarget, SignInHosts } = await import("./sign-in");

describe("where a site's sign-in page returns to", () => {
  it("is the same-site page in redir, next or return_to, never another site", () => {
    expect(returnTarget("https://www.overleaf.com/login?redir=%2Fproject%2Fabc")).toBe("https://www.overleaf.com/project/abc");
    expect(returnTarget("https://example.com/login?next=https%3A%2F%2Fevil.example%2F")).toBeUndefined();
    expect(returnTarget("https://example.com/login")).toBeUndefined();
  });
});

describe("sites whose sign-in came from the person's browser", () => {
  it("are found for their subdomains, kept on disk and forgotten on sign-out", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "key-signin-hosts-")), "sign-in-hosts.json");
    const hosts = new SignInHosts(file);
    hosts.noteShared([".overleaf.com"], "Google Chrome");
    expect(hosts.sharedFor("www.overleaf.com")).toEqual({ sites: ["overleaf.com"], browser: "Google Chrome" });
    expect(hosts.sharedFor("notoverleaf.com")).toBeUndefined();
    await new Promise((r) => setTimeout(r, 50));
    const again = new SignInHosts(file);
    expect(again.sharedFor("overleaf.com")?.browser).toBe("Google Chrome");
    again.forgetShared(["overleaf.com"]);
    await new Promise((r) => setTimeout(r, 50));
    expect(JSON.parse(readFileSync(file, "utf8")).shared).toEqual({});
  });
});
