// Main's native presenter receives only what the kernel approved (plugins.md §2.11): every
// instruction comes from a real kernel decision, through the recording presenter and the
// kernel's fake platform (headless: nothing is drawn, nothing opens).
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { realpathSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { WebContents } from "electron";
import { kernel } from "./kernel/client";
import { NativeServices, RecordingPresenter } from "./native-services";

const window = {} as Electron.BaseWindow;
const contents = {} as WebContents;
function fixture() {
  const presenter = new RecordingPresenter();
  return { presenter, services: new NativeServices({ kernel, presenter: () => presenter }) };
}
const dir = realpathSync(mkdtempSync(join(tmpdir(), "key-native-")));
const file = join(dir, "paper.pdf");
writeFileSync(file, "%PDF");

describe("native OS services through the kernel", () => {
  it("draws nothing without an approved decision for that service", async () => {
    const { presenter, services } = fixture();
    await expect(services.present(987654, {}, { window })).rejects.toThrow(/did not approve/);
    const other = await kernel().decide({ caller: { kind: "main" }, action: "library.summary.get", params: { workspaceId: "w1" } });
    await expect(services.present(other.id, {}, { window })).rejects.toThrow(/was for library.summary.get/);
    // A plugin without the os [dialogs] permission is refused before main sees anything.
    await expect(services.run("os.dialog.open", {}, { window }, undefined, { kind: "plugin", pluginId: "org.key.feeds" })).rejects.toThrow();
    expect(presenter.recorded).toEqual({ panels: [], shares: [], drags: [], notifications: [], withdrawn: [] });
  });

  it("gets the share sheet's one kind of item from the kernel, and its copies", async () => {
    const { presenter, services } = fixture();
    const result = await services.run<{ shared: boolean; filePaths: string[] }>("os.share.show", { paths: [file, join(dir, "gone.pdf")], urls: ["https://example.org", "javascript:alert(1)"], x: 3.6, y: 4 }, { window });
    expect(presenter.recorded.shares).toEqual([{ kind: "share", item: { filePaths: [file] }, x: 4, y: 4 }]);
    expect(result).toEqual({ shared: true, filePaths: [file] });
    const links = await services.run<{ filePaths: string[] }>("os.share.show", { urls: ["javascript:alert(1)", "https://example.org"] }, { window });
    expect(presenter.recorded.shares.at(-1)).toEqual({ kind: "share", item: { urls: ["https://example.org"] } });
    expect(links.filePaths).toEqual([]);
    // A note's Markdown is written by the kernel, in its own folder.
    const note = await services.run<{ filePaths: string[] }>("os.share.show", { textFile: { text: "# Hi", name: "Note: one", extension: "md" } }, { window });
    expect(note.filePaths[0]).toMatch(/key-share\/share-[0-9a-f]+\/Note one\.md$/);
    await expect(services.run("os.share.show", {}, { window })).rejects.toThrow(/nothing to share/);
  });

  it("drags only files that exist, as a decided ui caller", async () => {
    const { presenter, services } = fixture();
    await services.drag(contents, [file, join(dir, "gone.pdf")], undefined, { kind: "ui", windowId: 1 });
    expect(presenter.recorded.drags).toEqual([[file]]);
    await expect(services.drag(contents, [join(dir, "gone.pdf")])).rejects.toThrow(/not where Key last saw it/);
    expect(presenter.recorded.drags).toHaveLength(1);
  });

  it("posts notifications the kernel worded, and records the click", async () => {
    const { presenter, services } = fixture();
    let clicked = 0;
    const id = await services.notify({ title: "  No PDF found, page saved ", body: "x".repeat(600) }, () => clicked++);
    expect(presenter.recorded.notifications).toEqual([{ kind: "notification", id, title: "No PDF found, page saved", body: "x".repeat(400), silent: false }]);
    presenter.click(id);
    expect(clicked).toBe(1);
    await new Promise((r) => setTimeout(r, 50));
    const { entries } = await kernel().audit(undefined, 2000);
    expect(entries.some((e) => e.kind === "os" && e.subject === "os.notification.post" && e.outcome === "clicked")).toBe(true);
    const second = await services.notify({ title: "Second" });
    await services.withdraw(second);
    expect(presenter.recorded.withdrawn).toEqual([second]);
  });

  it("lets the kernel compose mail itself, through its fake platform here", async () => {
    const { presenter, services } = fixture();
    await services.mail({ to: ["a@example.org"], subject: "Paper", attachments: [file] });
    const calls = await kernel().os.fakeCalls();
    expect(calls.at(-1)).toMatchObject({ call: "mail", mail: { to: ["a@example.org"], subject: "Paper", attachments: [file] } });
    await expect(services.mail({ to: ["nobody"] })).rejects.toThrow(/not an email address/);
    expect(presenter.recorded.panels).toEqual([]);
  });

  it("audits panels without the paths chosen", async () => {
    const { presenter, services } = fixture();
    expect(await services.open(window, { title: "Add sources", multiple: true })).toEqual([]);
    expect(presenter.recorded.panels).toEqual([{ kind: "openPanel", title: "Add sources", properties: ["openFile", "multiSelections"] }]);
    const { entries } = await kernel().audit(undefined, 2000);
    expect(entries.some((e) => e.subject === "os.dialog.open" && e.outcome === "canceled")).toBe(true);
  });
});
