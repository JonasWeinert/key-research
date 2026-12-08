// @vitest-environment jsdom
// Tool row words, Markdown, diffs and terminal colours.
import { afterEach, describe, expect, it, vi } from "vitest";
import { classify, describe as label, groupLabel, program } from "../ui/labels";
import { AUTHOR_YEAR, LinkContext, Markdown, pickByTitle } from "../ui/markdown";
import { ansi, parsePatch } from "../ui/Panes";
import { ToolGroup, ToolRow } from "../ui/ToolRows";
import type { ToolItem } from "../ui/model";
import { cleanup, click, render } from "./test-harness";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
afterEach(cleanup);

const tool = (over: Partial<ToolItem>): ToolItem => ({
  kind: "tool", id: "t", at: 1000, turn: 1, tool: "command", title: "", detail: null, status: "completed", output: "", endedAt: 1400, call: null, decision: null, ...over,
});

describe("works named in an answer", () => {
  const names = (text: string) => [...text.matchAll(AUTHOR_YEAR)].map((m) => `${m[1]} ${m[2]}`);
  it("finds a first author and year however the agent writes them", () => {
    expect(names("Lagarde 2021 and Lagarde et al. (2021) agree; (Verbraak et al., 2019) and Hao & Cui, 2020 differ.")).toEqual(["Lagarde 2021", "Lagarde 2021", "Verbraak 2019", "Hao 2020"]);
    expect(names("Since 2020 the device costs less than 2,000 dollars.")).toEqual(["Since 2020"]);
  });
  it("tells two works by the same author and year apart by the title written after the name", () => {
    const two = [{ id: "a", title: "Why inequality could spread COVID-19" }, { id: "b", title: "Inequality in child health" }];
    expect(pickByTitle(two, ', "Why inequality could spread COVID-19" (The Lancet Public Health)')).toBe("a");
    expect(pickByTitle(two, " found the same.")).toBeNull();
    expect(pickByTitle([two[1]], " found the same.")).toBe("b");
  });
  it("doesn't repeat a chip's page in plain text after it", async () => {
    const container = await render(<Markdown text={"Yield was [57%](key://source/s1#page:6&quote=yield) (p. 7). Then (p. 8) stays."} />);
    expect(container.textContent).not.toContain("(p. 7)");
    expect(container.textContent).toContain("(p. 8)");
  });
});

describe("tool rows in words", () => {
  it("classifies commands and tools into read, search, edit, run, web and Key actions", () => {
    expect(program("cd chapters && FOO=1 rg -n x .")).toBe("rg");
    expect(["cat a.md", "rg -n peer", "pandoc a.md", "sed -n 1,20p a.md"].map((title) => classify(tool({ title })))).toEqual(["read", "search", "run", "read"]);
    expect(classify(tool({ tool: "fileChange", title: "Edit files" }))).toBe("edit");
    expect(classify(tool({ tool: "tool", title: "Read /a/b.md" }))).toBe("read");
    expect(classify(tool({ tool: "tool", title: "WebSearch" }))).toBe("web");
    expect(classify(tool({ tool: "tool", title: "mcp__key__note_get" }))).toBe("key");
  });

  it("says what Key's actions did, from the catalogue and the reply, never as JSON", () => {
    const call = { name: "library.source.search", title: "Search sources and notes", input: { query: "peer effects" }, ok: true, count: 12, itemTitle: null, error: null, output: null, startedAt: 0, endedAt: 1 };
    expect(label(tool({ tool: "tool", title: "mcp__key__library_source_search", call })).text).toBe("Searched your library for “peer effects” — 12 sources");
    expect(label(tool({ tool: "tool", title: "mcp__key__library_source_search", status: "running" })).text).toBe("Searching your library");
    expect(label(tool({ tool: "tool", title: "key.library_tag_add", status: "running" })).text).toBe("Adding tag");
    expect(label(tool({ tool: "tool", title: "x", call: { ...call, name: "library.tag.add", title: "Add tag", input: { tag: "peer" }, count: null } })).text).toBe("Added tag");
    expect(label(tool({ title: "rg -n \"peer effects\" chapters/" }))).toMatchObject({ text: "Searched", code: "peer effects" });
    expect(label(tool({ title: "cat chapters/methods.md" })).text).toBe("Read methods.md");
    expect(label(tool({ tool: "fileChange", title: "Edit files", detail: "a.md, b.md" })).text).toBe("Edited 2 files");
    expect(groupLabel([tool({ title: "cat a" }), tool({ title: "cat b" }), tool({ title: "rg x" })])).toBe("Read 2 files, searched once");
  });

  it("draws a row with its duration and status, and expands to the full call with long output folded", async () => {
    const output = Array.from({ length: 60 }, (_, i) => `line ${i}`).join("\n");
    const host = await render(<ToolRow item={tool({ title: "python check.py", status: "failed", output })} />);
    expect(host.textContent).toContain("Ran");
    expect(host.textContent).toContain("Failed");
    expect(host.textContent).toContain("0.4 s");
    await click(host.querySelector(".kx-agent-tool-row"));
    expect(host.querySelector(".kx-agent-output pre")?.textContent?.split("\n")).toHaveLength(24);
    await click([...host.querySelectorAll("button")].find((b) => b.textContent === "Show all 60 lines"));
    expect(host.querySelector(".kx-agent-output pre")?.textContent?.split("\n")).toHaveLength(60);
  });

  it("folds reads and searches into one row that expands to each", async () => {
    const host = await render(<ToolGroup items={[tool({ id: "a", title: "cat a.md" }), tool({ id: "b", title: "rg -n x" })]} />);
    expect(host.textContent).toContain("Read 1 file, searched once");
    await click(host.querySelector(".kx-agent-tool-row"));
    expect(host.querySelectorAll(".kx-agent-tool.is-nested")).toHaveLength(2);
  });
});

describe("Markdown answers", () => {
  it("draws headings, lists, task lists, tables, quotes and code with colours and a copy button", async () => {
    const text = "## Findings\n\n- one **bold**\n- two\n\n1. first\n2. second\n\n- [x] done\n- [ ] open\n\n| a | b |\n|---|--:|\n| x | 1 |\n\n> quoted\n\n```python\ndef f():\n    return 1\n```\n\nInline `code` and ~~gone~~.";
    const host = await render(<Markdown text={text} />);
    expect(host.querySelector("h2")?.textContent).toBe("Findings");
    expect(host.querySelectorAll("ul li")).toHaveLength(4);
    expect(host.querySelectorAll("ol li")).toHaveLength(2);
    expect(host.querySelector(".kx-agent-task.is-done")).toBeTruthy();
    expect(host.querySelector("td:last-child")?.getAttribute("style")).toContain("right");
    expect(host.querySelector("blockquote")?.textContent).toBe("quoted");
    expect(host.querySelector(".kx-agent-codeblock .tok-keyword")?.textContent).toBe("def");
    expect(host.querySelector('[aria-label="Copy code"]')).toBeTruthy();
    expect(host.querySelector("p code")?.textContent).toBe("code");
    expect(host.querySelector("del")?.textContent).toBe("gone");
    expect(host.innerHTML).not.toContain("**");
  });

  it("opens web links and key:// links through Key, and never renders raw HTML", async () => {
    const open = vi.fn();
    const host = await render(
      <LinkContext.Provider value={open}><Markdown text={"See [the source](key://source/s3), key://note/n1 and https://example.org.\n\n<script>alert(1)</script>"} /></LinkContext.Provider>,
    );
    const links = [...host.querySelectorAll("a")];
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["key://source/s3", "key://note/n1", "https://example.org"]);
    expect(links[0].className).toBe("kx-agent-cite");
    await click(links[0]);
    expect(open).toHaveBeenCalledWith("key://source/s3");
    expect(host.querySelector("script")).toBeNull();
  });
});

describe("panes", () => {
  it("parses a unified diff with line numbers and word highlights", () => {
    const { lines, added, removed } = parsePatch("--- a/x\n+++ b/x\n@@ -3,2 +3,2 @@ head\n same\n-We return to this\n+We return to identification\n");
    expect([added, removed]).toEqual([1, 1]);
    expect(lines.map((l) => [l.kind, l.old, l.new])).toEqual([["hunk", null, null], ["ctx", 3, 3], ["del", 4, null], ["add", null, 4]]);
    expect(lines[3].words).toBeTruthy();
  });

  it("colours ANSI output and drops other escapes", async () => {
    const host = await render(<pre>{ansi("\u001b[31mfail\u001b[0m ok \u001b[1;32mpass\u001b[0m\u001b[2K\r")}</pre>);
    expect(host.querySelector(".fg-red")?.textContent).toBe("fail");
    expect(host.querySelector(".is-bold.fg-green")?.textContent).toBe("pass");
    expect(host.textContent).toBe("fail ok pass");
  });
});
