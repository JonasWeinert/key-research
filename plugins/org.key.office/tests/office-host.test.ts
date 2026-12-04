import { describe, expect, it, vi } from "vitest";
// office-host logs through app-notices, which takes Electron's dialog when it loads. The app's
// files ask for the app's electron by its path (this folder has no node_modules of its own).
const electron = vi.hoisted(() => ({ dialog: { showErrorBox: () => undefined }, MessageChannelMain: class {} }));
// A stand-in engine process: answers at once, counts how often it was started and ended.
const engine = vi.hoisted(() => ({ started: 0, ended: 0 }));
vi.mock("../../../apps/key-office/apps/key/src/main/rust-bridge", () => ({
  RustHost: class {
    private live = true;
    constructor() {
      engine.started++;
    }
    invoke(command: string) {
      return Promise.resolve(command === "doc.open" ? { doc: 1 } : {});
    }
    isIdle() {
      return true;
    }
    isRunning() {
      return this.live;
    }
    shutdown() {
      this.live = false;
      engine.ended++;
      return Promise.resolve(true);
    }
  },
}));
vi.mock("electron", () => electron);
vi.mock("../../../apps/key-office/node_modules/electron/index.js", () => electron);
const { isDocumentPath, isPresentationPath, officeKind, OfficeHost } = await import("../main/office-host");

describe("officeKind", () => {
  it("sends Word files to the DOCX engine and decks to the PPTX one", () => {
    expect(officeKind("/a/Thesis.docx")).toBe("docx");
    expect(officeKind("/a/Notes.RTF")).toBe("docx");
    expect(officeKind("/a/Talk.pptx")).toBe("pptx");
    expect(officeKind("/a/Old talk.PPT")).toBe("pptx");
    expect(officeKind("/a/talk.key")).toBeUndefined();
    expect(officeKind("/a.pptx/notes.md")).toBeUndefined();
    expect(isDocumentPath("/a/Talk.potx")).toBe(true);
    expect(isPresentationPath("/a/Thesis.docx")).toBe(false);
  });
});

describe("OfficeHost", () => {
  it("ends the engine once nothing is open and starts it again when asked", async () => {
    vi.useFakeTimers();
    try {
      const host = new OfficeHost(process.execPath, undefined, { idleMs: 60_000 });
      await host.invoke("doc.recoverable");
      expect(engine.started).toBe(1);
      await vi.advanceTimersByTimeAsync(59_000);
      expect(engine.ended).toBe(0);
      await host.invoke("doc.recoverable");
      await vi.advanceTimersByTimeAsync(59_000);
      expect(host.running()).toBe(true);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(host.running()).toBe(false);
      expect(engine.ended).toBe(1);
      await host.invoke("doc.recoverable");
      expect(host.running()).toBe(true);
      expect(engine.started).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
