import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { PAGE_SCRIPTS, citeInOverleaf, overleafProject, type OverleafCiteDeps } from "./overleaf-cite";

const folder = mkdtempSync(join(tmpdir(), "key-overleaf-cite-"));
for (const name of PAGE_SCRIPTS) writeFileSync(join(folder, name), `/* ${name} */`);
const URL_ = "https://www.overleaf.com/project/abc123";

/** An Overleaf page as the extension's page code answers: each operation scripted by name. */
function page(answers: Record<string, (args: any) => unknown>) {
  const ops: { name: string; args: any }[] = [];
  let loaded = false;
  const injected: string[] = [];
  return {
    ops,
    injected,
    async executeJavaScript(code: string) {
      if (code.startsWith("typeof globalThis.KeyBrowser")) return loaded;
      const call = code.match(/adapterOperation\(("[^"]+"), (.*)\)\)\.then\(\(result\)/s);
      if (!call) {
        injected.push(code);
        loaded = true;
        return true;
      }
      const name = JSON.parse(call[1]), args = JSON.parse(call[2]);
      ops.push({ name, args });
      try {
        return { result: answers[name]?.(args) ?? true };
      } catch (error) {
        return { error: (error as Error).message };
      }
    },
  };
}
function deps(over: Partial<OverleafCiteDeps> = {}): OverleafCiteDeps & { copied: string[]; remembered: [string, string][] } {
  const copied: string[] = [], remembered: [string, string][] = [];
  return {
    copied,
    remembered,
    scriptsFolder: () => folder,
    pick: async () => [{ id: "s1", locator: "12", label: "page" }, { id: "s2" }],
    keySources: async (keys) => keys.map((k) => (k === "nobody" ? null : `id-${k}`)),
    cite: async (ids, workspaceId, items) => ({ text: "(Doe, 2020)", keys: ["doe2020", "roe2021"], bibtex: "@article{doe2020,}\n@book{roe2021,}", ids, items, workspace: { id: workspaceId } }),
    bibliography: async (existing, incoming) => ({ text: `${existing}${incoming}` }),
    chosenBibliography: async () => undefined,
    rememberBibliography: async (project, file) => void remembered.push([project, file]),
    chooseBibliography: async (files) => files[1],
    copy: (text) => void copied.push(text),
    ...over,
  };
}

describe("Cite in Overleaf in Key's browser", () => {
  it("knows an Overleaf project by its address, as the extension does", () => {
    expect(overleafProject("https://www.overleaf.com/project/abc123?x=1")).toBe("https://www.overleaf.com/project/abc123");
    expect(overleafProject("https://overleaf.com/project/abc123/detached")).toBe("https://overleaf.com/project/abc123");
    expect(overleafProject("https://www.overleaf.com/learn")).toBe("");
    expect(overleafProject("https://overleaf.com.evil.test/project/1")).toBe("");
  });

  it("loads the extension's page code once, picks in Key's finder, inserts the command and merges the .bib", async () => {
    const p = page({
      save: () => ({ handle: "h1", overleaf: { files: ["refs.bib"] } }),
      insert: () => ({ pendingBibliography: true, existing: "% refs\n", incoming: "@article{doe2020,}" }),
      bibliography: () => ({ ok: true }),
    });
    const d = deps();
    expect(await citeInOverleaf(p, URL_, "w", d)).toEqual({ inserted: true });
    expect(p.injected).toHaveLength(1);
    expect(p.injected[0]).toContain("/* overleaf.js */");
    expect(p.ops.map((o) => o.name)).toEqual(["save", "insert", "bibliography"]);
    const insert = p.ops[1].args;
    expect(insert.handle).toBe("h1");
    expect(insert.settings).toEqual({ plainFormat: "latex", citeCommand: "cite", bibliography: "refs.bib" });
    expect(insert.citation.items).toEqual([{ id: "s1", locator: "12", label: "page" }, { id: "s2" }]);
    expect(p.ops[2].args).toEqual({ handle: "h1", text: "% refs\n@article{doe2020,}" });
    expect(d.remembered).toEqual([["https://www.overleaf.com/project/abc123", "refs.bib"]]);
    // Loaded already: a second citation does not inject again.
    await citeInOverleaf(p, URL_, "w", d);
    expect(p.injected).toHaveLength(1);
  });

  it("asks which .bib among several, once per project, and keeps the remembered one", async () => {
    const save = () => ({ handle: "h", overleaf: { files: ["a.bib", "b.bib"] } });
    const choose = vi.fn(async (files: string[]) => files[1]);
    const p = page({ save, insert: () => ({ ok: true }) });
    await citeInOverleaf(p, URL_, "w", deps({ chooseBibliography: choose }));
    expect(choose).toHaveBeenCalledWith(["a.bib", "b.bib"]);
    expect(p.ops[1].args.settings.bibliography).toBe("b.bib");
    const q = page({ save, insert: () => ({ ok: true }) });
    const again = vi.fn(async () => undefined);
    await citeInOverleaf(q, URL_, "w", deps({ chooseBibliography: again, chosenBibliography: async () => "a.bib" }));
    expect(again).not.toHaveBeenCalled();
    expect(q.ops[1].args.settings.bibliography).toBe("a.bib");
  });

  it("a closed finder or a cancelled choice leaves the page as it was", async () => {
    const p = page({ save: () => ({ handle: "h", overleaf: { files: ["refs.bib"] } }) });
    expect(await citeInOverleaf(p, URL_, "w", deps({ pick: async () => null }))).toEqual({ inserted: false });
    expect(p.ops.map((o) => o.name)).toEqual(["save", "cancel"]);
    const q = page({ save: () => ({ handle: "h", overleaf: { files: ["a.bib", "b.bib"] } }) });
    expect(await citeInOverleaf(q, URL_, "w", deps({ chooseBibliography: async () => undefined }))).toEqual({ inserted: false });
    expect(q.ops.map((o) => o.name)).toEqual(["save", "cancel"]);
  });

  it("a .bib Key cannot write: its entries go on the clipboard, and Key says so", async () => {
    const p = page({
      save: () => ({ handle: "h", overleaf: { files: ["refs.bib"] } }),
      insert: () => ({ pendingBibliography: true, existing: "", incoming: "@x{}" }),
      bibliography: (args) => ({ ok: true, clipboardText: "@x{}", notice: String(args.error) }),
    });
    const d = deps({ bibliography: async () => { throw new Error("refs.bib is read-only"); } });
    const outcome = await citeInOverleaf(p, URL_, "w", d);
    expect(p.ops[2].args).toEqual({ handle: "h", error: "refs.bib is read-only" });
    expect(d.copied).toEqual(["@x{}"]);
    expect(outcome.notice).toBe("Citation inserted. refs.bib is read-only. Its BibTeX entry is on the clipboard: paste it into your .bib file.");
  });

  it("in a \\cite command: the finder opens on its works, the answer replaces it, Remove citation takes it out", async () => {
    const save = () => ({ handle: "h", overleaf: { files: ["refs.bib"] }, at: { format: "latex", keys: ["doe", "roe"] } });
    const pick = vi.fn(async () => [{ id: "id-doe" }, { id: "s3" }]);
    const p = page({ save, insert: () => ({ ok: true }) });
    expect(await citeInOverleaf(p, URL_, "w", deps({ pick }))).toEqual({ inserted: true });
    expect(pick).toHaveBeenCalledWith("w", [{ id: "id-doe" }, { id: "id-roe" }]);
    expect(p.ops[1]).toMatchObject({ name: "insert", args: { handle: "h", edit: true } });
    const q = page({ save, remove: () => ({ ok: true, removed: true }) });
    expect(await citeInOverleaf(q, URL_, "w", deps({ pick: async () => [] }))).toEqual({ inserted: false, removed: true });
    expect(q.ops.map((o) => o.name)).toEqual(["save", "remove"]);
    const r = page({ save: () => ({ ...save(), at: { format: "latex", keys: ["doe", "nobody"] } }) });
    const never = vi.fn();
    await expect(citeInOverleaf(r, URL_, "w", deps({ pick: never }))).rejects.toThrow(/no work with the key nobody/);
    expect(never).not.toHaveBeenCalled();
    expect(r.ops.map((o) => o.name)).toEqual(["save", "cancel"]);
  });

  it("says what to do off a TeX file, and off Overleaf", async () => {
    const p = page({ save: () => { throw new Error("Open a TeX file in Overleaf before inserting a citation"); } });
    await expect(citeInOverleaf(p, URL_, "w", deps())).rejects.toThrow(/Open a TeX file/);
    await expect(citeInOverleaf(p, "https://example.test/", "w", deps())).rejects.toThrow(/Overleaf project/);
    const q = page({ save: () => ({ handle: "h" }) });
    await expect(citeInOverleaf(q, URL_, "w", deps())).rejects.toThrow(/Click into your \.tex file/);
    expect(q.ops.map((o) => o.name)).toEqual(["save", "cancel"]);
  });
});
