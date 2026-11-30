// Threads for the agent specimen and its tests: a literature task in Key, as the runtime and
// Key's tool gate report it (the event shapes of main/agent/runtime.ts and service.ts).
import type { Entry, ProviderStatus, ThreadSummary } from "./model";

// Relative to now, so times and the running turn's elapsed time read as they would.
const now = Math.floor(Date.now() / 60_000) * 60_000;
const at = (minutes: number) => now - minutes * 60_000;

export const PROVIDERS: ProviderStatus[] = [
  { id: "codex", label: "Codex", available: true, path: "/opt/homebrew/bin/codex", version: "0.163.0", install: null, problem: null },
  { id: "claude", label: "Claude Code", available: true, path: "/Users/me/.local/bin/claude", version: "2.1.330", install: null, problem: null },
  { id: "acp", label: "ACP agent", available: true, path: null, version: null, install: { summary: "", command: null, url: "https://agentclientprotocol.com/overview/agents" }, problem: null },
];

export const THREADS: ThreadSummary[] = [
  { id: "t1", title: "Related work on classroom peer effects", provider: "claude", model: "sonnet", updatedAt: Date.now() - 2 * 60_000, workspaceId: "w", status: "waiting", preview: "Find what my library says about peer effects" },
  { id: "t2", title: "Rename figure files to match captions", provider: "codex", updatedAt: Date.now() - 3 * 3_600_000, workspaceId: "w", status: "running" },
  { id: "t3", title: "Summarise reviewer comments into a table", provider: "codex", updatedAt: Date.now() - 26 * 3_600_000, workspaceId: "w", status: "idle" },
  { id: "t4", title: "Check the analysis script runs on the new data", provider: "acp", updatedAt: Date.now() - 4 * 86_400_000, workspaceId: "w", status: "failed" },
  { id: "t5", title: "Draft the abstract from the introduction", provider: "claude", updatedAt: Date.now() - 12 * 86_400_000, workspaceId: "w", status: "idle" },
  { id: "t6", title: "Find retracted papers in the reading list", provider: "claude", updatedAt: Date.now() - 45 * 86_400_000, workspaceId: "w", status: "idle" },
];

const patch = [
  "--- a/chapters/related-work.md",
  "+++ b/chapters/related-work.md",
  "@@ -3,5 +3,9 @@ ## Related work",
  " Students learn from one another, but measuring how much is hard.",
  "-Early studies compared classes with different peers (Hoxby 2000).",
  "+Early studies compared classes with different peers [@hoxby2000], and",
  "+random assignment of roommates gave the first clean estimates [@sacerdote2001].",
  " Manski's reflection problem explains why simple regressions mislead.",
  "-We return to this in section 4.",
  "+We return to identification in section 4, where we use the",
  "+lottery-based assignment described by @zimmerman2003.",
  " ",
].join("\n");

const answer = [
  "Your library has **12 sources** on peer effects; four of them study classrooms directly. The strongest evidence comes from random assignment:",
  "",
  "| Study | Setting | Design | Effect on GPA |",
  "|---|---|---|---:|",
  "| [Sacerdote 2001](key://source/s3) | Dartmouth roommates | Random assignment | 0.12 |",
  "| [Zimmerman 2003](key://source/s6) | Williams College | Natural experiment | 0.08 |",
  "| [Hoxby 2000](key://source/s4) | Texas schools | Cohort variation | 0.10 |",
  "",
  "### What the paragraph should say",
  "",
  "1. Peers matter, but effects are **small and non-linear**.",
  "2. Identification needs exogenous assignment — see Manski's *reflection problem*.",
  "3. Your note [Identification notes](key://note/n12) already makes this point; I linked it.",
  "",
  "I drafted it in `chapters/related-work.md` with citation keys from `references.bib`:",
  "",
  "```bibtex",
  "@article{sacerdote2001,",
  "  author  = {Sacerdote, Bruce},",
  "  title   = {Peer Effects with Random Assignment},",
  "  journal = {Quarterly Journal of Economics},",
  "  year    = {2001}",
  "}",
  "```",
  "",
  "> The citation for Zimmerman has no page numbers in your library; I left the locator out.",
].join("\n");

const firstTurn: Entry[] = [
  { type: "thread", provider: "claude", access: "ask", model: "sonnet", at: at(14) },
  { type: "session.ready", nativeId: "x", model: "sonnet", at: at(14) },
  { type: "user", text: "Find what my library says about peer effects in classrooms and draft a short related-work paragraph in chapters/related-work.md.", at: at(13) },
  { type: "reasoning.delta", itemId: "th1", text: "The user wants a related-work paragraph. First search the library, then read the strongest sources, then edit the chapter.", at: at(13) },
  { type: "tool.started", itemId: "k1", kind: "tool", title: "mcp__key__library_source_search", detail: null, at: at(13) },
  { type: "key.call", name: "library.source.search", title: "Search sources and notes", input: { workspaceId: "w", query: "peer effects", limit: 25 }, ok: true, count: 12, itemTitle: null, error: null, output: "[\n  { \"id\": \"s3\", \"title\": \"Peer effects with random assignment\" },\n  …\n]", startedAt: at(13), endedAt: at(13) + 420, at: at(13) },
  { type: "tool.completed", itemId: "k1", status: "completed", output: "", at: at(13) + 420 },
  { type: "tool.started", itemId: "k2", kind: "tool", title: "mcp__key__library_source_get", detail: null, at: at(13) + 500 },
  { type: "key.call", name: "library.source.get", title: "Get source", input: { workspaceId: "w", id: "s3" }, ok: true, count: null, itemTitle: "Peer effects with random assignment: results for Dartmouth roommates", error: null, output: "{ \"id\": \"s3\", \"year\": 2001 }", startedAt: at(13) + 500, endedAt: at(13) + 690, at: at(13) + 690 },
  { type: "tool.completed", itemId: "k2", status: "completed", output: "", at: at(13) + 690 },
  { type: "tool.started", itemId: "r1", kind: "tool", title: "Read /Users/me/Thesis/chapters/related-work.md", detail: null, at: at(12) },
  { type: "tool.completed", itemId: "r1", status: "completed", output: "## Related work\n\nStudents learn from one another, but measuring how much is hard.", at: at(12) + 80 },
  { type: "tool.started", itemId: "r2", kind: "command", title: "rg -n \"@(hoxby|sacerdote|zimmerman)\" references.bib", detail: null, at: at(12) + 100 },
  { type: "tool.completed", itemId: "r2", status: "completed", output: "14:@article{hoxby2000,\n31:@article{sacerdote2001,\n52:@article{zimmerman2003,", at: at(12) + 260 },
  { type: "tool.started", itemId: "r3", kind: "tool", title: "Read /Users/me/Thesis/references.bib", detail: null, at: at(12) + 300 },
  { type: "tool.completed", itemId: "r3", status: "completed", output: "@article{hoxby2000, …}", at: at(12) + 350 },
  { type: "tool.started", itemId: "r4", kind: "tool", title: "Grep", detail: null, at: at(12) + 400 },
  { type: "tool.completed", itemId: "r4", status: "completed", output: "chapters/methods.md:12", at: at(12) + 520 },
  { type: "tool.started", itemId: "f1", kind: "command", title: "python scripts/check_refs.py --strict", detail: null, at: at(12) + 600 },
  { type: "tool.completed", itemId: "f1", status: "failed", output: "Traceback (most recent call last):\n  File \"scripts/check_refs.py\", line 4, in <module>\n    import bibtexparser\nModuleNotFoundError: No module named 'bibtexparser'", at: at(12) + 1900 },
  { type: "tool.started", itemId: "e1", kind: "fileChange", title: "Edit /Users/me/Thesis/chapters/related-work.md", detail: null, at: at(11) },
  { type: "diff", itemId: "e1", path: "chapters/related-work.md", patch, at: at(11) },
];
const approvalAsk: Entry = { type: "approval.requested", requestId: "r1", kind: "fileChange", title: "Edit /Users/me/Thesis/chapters/related-work.md", detail: "Cite the three random-assignment studies with keys from references.bib.", cwd: "/Users/me/Thesis", at: at(11) };
const firstDone: Entry[] = [
  approvalAsk,
  { type: "approval.resolved", requestId: "r1", decision: "allow", at: at(10) },
  { type: "tool.completed", itemId: "e1", status: "completed", output: "", at: at(10) + 300 },
  { type: "tool.started", itemId: "c1", kind: "command", title: "pandoc chapters/related-work.md --citeproc --bibliography references.bib -o /tmp/related-work.html", detail: null, at: at(10) + 400 },
  { type: "tool.output", itemId: "c1", text: "\u001b[33m[WARNING]\u001b[0m Citeproc: citation zimmerman2003 has no page locator\n\u001b[32m✓\u001b[0m Wrote /tmp/related-work.html (\u001b[1m4.2 KB\u001b[0m)\n", at: at(10) + 2000 },
  { type: "tool.completed", itemId: "c1", status: "completed", output: null, at: at(10) + 2100 },
  { type: "message.completed", itemId: "m1", text: answer, at: at(9) },
  { type: "turn.completed", status: "completed", error: null, at: at(9) },
];
const secondTurn: Entry[] = [
  { type: "user", text: "Tag the four classroom studies 'peer-effects' so I can find them later.", at: at(3) },
  { type: "tool.started", itemId: "k3", kind: "tool", title: "mcp__key__library_tag_add", detail: null, at: at(3) },
];
const keyAsk: Entry = {
  type: "approval.requested", requestId: "key-1", kind: "tool", title: "Add tag", detail: "library.tag.add\n{ … }", cwd: null, at: at(2),
  action: "library.tag.add", input: { tag: "peer-effects", ids: ["s3", "s4", "s6", "s9"] },
};

/** A long thread for the performance test: 1,000 turns with tool rows and large outputs. */
function longThread(turns: number): Entry[] {
  const entries: Entry[] = [{ type: "thread", provider: "codex", access: "auto", model: null, at: at(5000) }];
  for (let i = 0; i < turns; i++) {
    const t = at(5000 - i * 4);
    entries.push({ type: "user", text: `Check source ${i + 1} for a page locator and fix its citation.`, at: t });
    entries.push({ type: "tool.started", itemId: `c${i}`, kind: "command", title: `rg -n "source-${i + 1}" chapters/`, detail: null, at: t });
    entries.push({ type: "tool.completed", itemId: `c${i}`, status: "completed", output: Array.from({ length: i % 10 === 0 ? 400 : 3 }, (_, k) => `chapters/ch${k % 7}.md:${k + 10}: see source ${i + 1}`).join("\n"), at: t + 300 });
    entries.push({ type: "message.completed", itemId: `m${i}`, text: `Source ${i + 1} is cited **${(i % 4) + 1 === 1 ? "once" : `${(i % 4) + 1} times`}**; the locator is \`p. ${i + 3}\`. Nothing else needed changing.`, at: t + 600 });
    entries.push({ type: "turn.completed", status: "completed", error: null, at: t + 600 });
  }
  return entries;
}

export const FIXTURES: Record<string, { entries: Entry[]; running?: boolean }> = {
  new: { entries: [] },
  setup: { entries: [] },
  approval: { entries: [...firstTurn, approvalAsk], running: true },
  long: { entries: [...firstTurn, ...firstDone] },
  key: { entries: [...firstTurn, ...firstDone, ...secondTurn, keyAsk], running: true },
  running: { entries: [...firstTurn.slice(0, 12)], running: true },
  error: { entries: [...firstTurn.slice(0, 3), { type: "turn.completed", status: "failed", error: "Claude Code is not signed in. Run `claude` in Terminal and sign in, then try again.", at: at(12) }] },
  perf: { entries: longThread(1000) },
  stream: { entries: [...firstTurn.slice(0, 2)] },
};

/** An answer as the provider streams it: a turn, deltas of a few words, then completion. */
export function streamOf(text: string = answer, words = 3): Entry[] {
  const parts = text.match(new RegExp(`(?:\\S+\\s*){1,${words}}`, "g")) ?? [text];
  return [
    { type: "user", text: "Find what my library says about peer effects in classrooms." },
    { type: "turn.started", turnId: "x" },
    { type: "tool.started", itemId: "s1", kind: "tool", title: "mcp__key__library_source_search", detail: null },
    { type: "key.call", name: "library.source.search", title: "Search sources and notes", input: { query: "peer effects" }, ok: true, count: 12, itemTitle: null, error: null, output: null, startedAt: Date.now(), endedAt: Date.now() + 300 },
    { type: "tool.completed", itemId: "s1", status: "completed", output: "" },
    ...parts.map((part) => ({ type: "message.delta", itemId: "sm", turnId: "x", text: part })),
    { type: "message.completed", itemId: "sm", turnId: "x", text },
    { type: "turn.completed", turnId: "x", status: "completed", error: null },
  ];
}
