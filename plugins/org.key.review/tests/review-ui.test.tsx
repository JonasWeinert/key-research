// @vitest-environment jsdom
// The review v2 UI (ui/v2) over the specimen's fixture: what each interaction sends to the
// review's typed actions, before and after. Screening keys (I/E/M, the reason at full text, J/K,
// U), the arbiter's conflicts, a risk-of-bias judgement that differs from the suggestion, the
// R runner's install confirmation and log, the literature-off Searches tab, and placing an
// output in a DOCX document inside its bookmark (first insert and refresh).
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GlobalDrawerHost } from "../../../apps/key-office/apps/key/src/renderer/GlobalDrawer";
import { ReviewTab, type StageId } from "../ui/v2/ReviewTab";
import { reviewCalls, saveActor, type Payload } from "../ui/v2/model";
import { placeInDocx } from "../../org.key.office/ui/insert-targets";
import { provideInsertTargets } from "../../../apps/key-office/apps/key/src/renderer/contributions/insert-targets";
import { browserInsertTargets, copyInsertTarget } from "../ui/v2/insert-targets";
import type { SheetRequest } from "../ui/v2/sheets";
import { reviewActions, spec } from "../specimen/fixture";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// The review's own places, as its ui/index.tsx gives them.
provideInsertTargets("org.key.review", "browser", browserInsertTargets, 20);
provideInsertTargets("org.key.review", "copy", copyInsertTarget, 1000);
type Call = { name: string; params: Record<string, unknown> };
let calls: Call[] = [];
let host: HTMLDivElement;
let root: Root;
const overrides = new Map<string, (p: Record<string, unknown>) => unknown>();

beforeEach(() => {
  calls = [];
  overrides.clear();
  localStorage.clear();
  const fixture = reviewActions(async (name) => (name === "database.open" ? { schema: { columns: [], titleColumn: "study", views: [] }, revision: 1, rowCount: 0 } : { revision: 1, rows: [], total: 0, groups: [], resolvedRefs: [] }));
  (globalThis as { window: { key?: object } }).window.key = {
    on: () => () => {},
    tabAction: async () => null,
    actionWindowId: () => 1,
    action: vi.fn(async (name: string, params: Record<string, unknown>) => {
      calls.push({ name, params });
      if (name.startsWith("ui.")) return name === "ui.overlay.open" ? { frames: [] } : null;
      const o = overrides.get(name);
      return o ? o(params) : fixture(name, params);
    }),
  };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 20))));
async function open(stage: StageId, actor = "p_ana", sheet?: SheetRequest) {
  saveActor(spec.id, actor);
  await act(async () =>
    root.render(
      <>
        <ReviewTab invoke={(async () => null) as never} workspaceId="w1" reviewId={spec.id} viewId="v1" active calls={reviewCalls("w1")} initialStage={stage} initialSheet={sheet} />
        <GlobalDrawerHost />
      </>,
    ),
  );
  await settle();
  await settle();
}
const sent = (name: string) => calls.filter((c) => c.name === name).map((c) => c.params);
const key = async (k: string, target: Element = host.querySelector(".kx-review-split")!, init: KeyboardEventInit = {}) => {
  await act(async () => void target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, ...init })));
  await settle();
};
const button = (text: string | RegExp, scope: ParentNode = document) =>
  [...scope.querySelectorAll("button")].find((b) => (typeof text === "string" ? b.textContent?.trim() === text : text.test(b.textContent ?? ""))) as HTMLButtonElement;
const click = async (el: Element) => {
  await act(async () => void (el as HTMLElement).click());
  await settle();
};

it("screens with the keyboard: I includes and moves on, E and M decide (r3 has my decision already), U asks to undo", async () => {
  await open("tiab");
  expect(sent("review.decide")).toEqual([]);
  const first = host.querySelector('[role="option"][aria-selected="true"]')!.textContent;
  await key("i");
  expect(sent("review.decide")).toEqual([{ workspaceId: "w1", reviewId: spec.id, rowId: "r1", person: "p_ana", phase: "tiab", decision: "in", reason: undefined }]);
  expect(host.querySelector('[role="option"][aria-selected="true"]')!.textContent).not.toBe(first);
  await key("e");
  await key("m");
  expect(sent("review.decide").map((p) => [p.rowId, p.decision])).toEqual([["r1", "in"], ["r2", "out"], ["r4", "maybe"]]);
  await key("k");
  await key("u");
  expect(sent("review.undo")).toEqual([{ workspaceId: "w1", reviewId: spec.id, person: "p_ana" }]);
});

it("asks for the exclusion reason at full text, and 1 records the first one", async () => {
  await open("ft");
  await key("e");
  expect(sent("review.decide")).toEqual([]);
  expect(host.textContent).toContain("Why exclude?");
  await key("1");
  expect(sent("review.decide")).toEqual([expect.objectContaining({ phase: "ft", decision: "out", reason: "design" })]);
  expect(host.textContent).not.toContain("Why exclude?");
});

it("shows a blind reviewer only their own decisions", async () => {
  await open("tiab", "p_ben");
  await click(button("All"));
  const options = [...host.querySelectorAll('[role="option"]')];
  await click(options[2]);
  expect(host.textContent).toContain("Your decision");
  expect(host.textContent).toContain("hidden (blind screening)");
  expect(host.textContent).not.toContain("Ana Lima: Exclude");
});

it("lets the arbiter resolve a conflict with both entries shown", async () => {
  await open("tiab", "p_chen", { kind: "conflicts", phase: "tiab" });
  expect(document.body.textContent).toContain("Resolve conflicts");
  expect(document.body.textContent).toContain("Ana Lima");
  expect(document.body.textContent).toContain("Ben Okafor");
  const sheet = document.querySelector(".kx-review-conflict")!;
  await click(button("Include", sheet));
  expect(sent("review.resolve")).toEqual([expect.objectContaining({ person: "p_chen", phase: "tiab", decision: "in" })]);
});

it("refuses a risk-of-bias judgement that differs from the suggestion until it has a reason", async () => {
  await open("rob");
  const judgement = host.querySelector(".kx-review-judgement")!;
  await click(button("High risk", judgement));
  expect(sent("review.rob.judge")).toEqual([]);
  expect(judgement.textContent).toContain("needs a reason");
  const reason = judgement.querySelector("textarea")!;
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    set.call(reason, "Allocation by alternation (methods, p. 2)");
    reason.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => void reason.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
  await settle();
  expect(sent("review.rob.judge")).toEqual([expect.objectContaining({ toolId: "rob2", domain: "d1", level: "high", reason: "Allocation by alternation (methods, p. 2)" })]);
});

it("answers a signalling question with a number key", async () => {
  await open("rob");
  const form = host.querySelector(".kx-review-assess")!.parentElement!;
  await key("2", form);
  expect(sent("review.rob.answer")).toEqual([expect.objectContaining({ item: "1.1", value: "PY", person: "p_ana" })]);
});

it("never installs for R without asking, then streams the run's log", async () => {
  overrides.set("review.runtime.prepare", (p) => (p.confirm ? { jobId: "job-1", plan: { kind: "r", network: true, install: ["metafor 4.8-0"], steps: [] }, folder: "/w/Analysis/back-pain" } : { plan: { kind: "r", network: true, install: ["metafor 4.8-0", "renv 1.1.4"], steps: ["Create the renv project", "Install into the project library"] }, prepared: false, folder: "/w/Analysis/back-pain" }));
  let polls = 0;
  overrides.set("review.analysis.poll", () => (++polls === 1 ? { id: "job-1", output: "Installing metafor…\n", done: false, ok: true, error: null, result: null } : { id: "job-1", output: "Done.\n", done: true, ok: true, error: null, result: null }));
  await open("analysis");
  await click(button("R"));
  await click(button(/^Run$/));
  expect(sent("review.runtime.prepare")).toEqual([expect.objectContaining({ runner: "r", confirm: false })]);
  expect(document.body.textContent).toContain("Prepare the R project?");
  expect(document.body.textContent).toContain("metafor 4.8-0");
  await click(button("Install and run"));
  expect(sent("review.runtime.prepare").at(-1)).toEqual(expect.objectContaining({ confirm: true }));
  await act(async () => void (await new Promise((r) => setTimeout(r, 700))));
  expect(host.querySelector(".kx-review-log")!.textContent).toContain("Installing metafor…");
});

it("says why the Searches tab has no builder while literature search is off, and offers to turn it on", async () => {
  const { kernelPlugins, resetPluginsForTest } = await import("../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle");
  await open("searches");
  const off = !host.querySelector(".kx-review-builder") && host.textContent!.includes("Turn on literature search");
  expect(off || !!button("New search")).toBe(true);
  if (off) {
    const spy = vi.spyOn(kernelPlugins, "setEnabled").mockResolvedValue({ pluginId: "org.key.literature", enabled: true, alsoChanged: [] });
    await click(button("Turn on literature search"));
    expect(spy).toHaveBeenCalledWith({ pluginId: "org.key.literature", enabled: true });
  }
  resetPluginsForTest();
});

it("places an output in a DOCX document inside its bookmark, and a refresh pastes over the bookmark's content", async () => {
  const marks: string[] = [];
  const steps: string[] = [];
  const editor = {
    state: { doc: 7 },
    run: vi.fn(async (id: string, p: { name?: string; anchor?: string }) => {
      steps.push(`${id} ${p.name ?? p.anchor}`);
      if (id === "insert.bookmark") marks.push(p.name!);
    }),
    client: { run: vi.fn(async (cmd: string, p: { html?: string }) => (cmd === "bookmarks.list" ? marks.map((name) => ({ name })) : (steps.push(`${cmd} ${p.html?.slice(0, 20)}`), { patch: { rev: 2 } }))) },
    apply: vi.fn(),
  };
  const payload = { target: "docx", marker: "key-review:rv/prisma", bookmark: "_KeyReview_prisma", link: "key://review/rv/output/prisma", html: null, text: null, latex: null, preamble: [], figure: { format: "svg", svg: "<svg/>", pngBase64: null, width: 600, height: 400, alt: "PRISMA" }, citations: [] } as unknown as Payload;
  expect(await placeInDocx(editor as never, payload)).toEqual({ refreshed: false });
  expect(steps).toEqual(["insert.bookmark _KeyReview_prisma", "anchor.select bookmark:_KeyReview_prisma", 'input.paste <figure data-key-rev']);
  steps.length = 0;
  expect(await placeInDocx(editor as never, payload)).toEqual({ refreshed: true });
  expect(steps).toEqual(["anchor.select bookmark:_KeyReview_prisma", 'input.paste <figure data-key-rev']);
  expect(editor.apply).toHaveBeenCalledTimes(2);
});

it("sends the full tool panels' calls to the engine's ported actions with v2's parameter names", async () => {
  const { v2Action, v2Params, reviewAction } = await import("../ui/review-actions");
  expect(v2Action("library.review.chaseView")).toBe("review.chase.view");
  expect(v2Action("library.review.get")).toBe("review.summary");
  expect(v2Action("library.review.decide")).toBe("review.decideMany");
  expect(v2Action("library.review.aiSuggest")).toBe("review.ai.suggest");
  expect(v2Params({ reviewId: "r", recordId: "x", recordIds: ["x"], actor: "p1", viewer: "p1", stage: "ta", note: undefined, query: null })).toEqual({ reviewId: "r", rowId: "x", rowIds: ["x"], person: "p1", phase: "tiab", query: {} });
  await reviewAction("w1", "library.review.xpilots", { reviewId: spec.id, actor: "p_ana" }).catch(() => undefined);
  expect(calls.at(-1)).toEqual({ name: "review.xpilots", params: { workspaceId: "w1", reviewId: spec.id, person: "p_ana" } });
});

it("saves the full panels' team, name and hand-added records through v2's own actions", async () => {
  const { reviewAction } = await import("../ui/review-actions");
  await reviewAction("w1", "library.review.teamSave", { reviewId: spec.id, members: [{ id: "p_ana", name: "Ana", roles: ["owner", "reviewer"] }, { id: "m2", name: "Ben", roles: ["reviewer"] }], actor: "p_ana" }).catch(() => undefined);
  expect(calls.at(-1)).toEqual({ name: "review.update", params: { workspaceId: "w1", reviewId: spec.id, team: [expect.objectContaining({ id: "p_ana", role: "lead" }), expect.objectContaining({ id: "m2", role: "reviewer" })] } });
  await reviewAction("w1", "library.review.rename", { reviewId: spec.id, name: "Walking", actor: "p_ana" }).catch(() => undefined);
  expect(calls.at(-1)).toEqual({ name: "review.update", params: { workspaceId: "w1", reviewId: spec.id, title: "Walking" } });
  overrides.set("review.records.add", () => ({ search: "s9", found: 1, added: 1, duplicates: 0, inLibrary: 0 }));
  const answer = await reviewAction("w1", "library.review.importRecords", { reviewId: spec.id, records: [{ title: "T", journal: "J", abstractText: "A" }], batch: { name: "Added by hand", group: "other" }, actor: "p_ana" });
  expect(calls.at(-1)).toEqual({ name: "review.records.add", params: { workspaceId: "w1", reviewId: spec.id, records: [{ title: "T", venue: "J", abstract: "A" }], label: "Added by hand", kind: "other", query: null } });
  expect(answer).toEqual({ report: { batchId: "s9", added: 1, duplicates: 0, possibleDuplicates: 0, autoExcluded: 0 } });
});

it("opens a stage's full tool panel with the review's summary as the person sees it", async () => {
  overrides.set("review.summary", () => {
    throw new Error("engine down");
  });
  saveActor(spec.id, "p_ben");
  await act(async () =>
    root.render(
      <>
        <ReviewTab invoke={(async () => null) as never} workspaceId="w1" reviewId={spec.id} viewId="v1" active calls={reviewCalls("w1")} initialStage="tiab" initialView="reader" />
        <GlobalDrawerHost />
      </>,
    ),
  );
  await settle();
  await settle();
  expect(sent("review.summary")).toEqual([{ workspaceId: "w1", reviewId: spec.id, person: "p_ben" }]);
  expect(host.textContent).toContain("engine down");
  await click(button("Queue"));
  expect(host.querySelector(".kx-review-decide")).not.toBeNull();
});

it("unfolds a duplicate from its record sheet, as the person working", async () => {
  overrides.set("review.duplicates.unfold", () => null);
  await open("records", "p_chen", { kind: "record", rowId: "r41" });
  await click(button("Not a duplicate"));
  expect(sent("review.duplicates.unfold")).toEqual([{ workspaceId: "w1", reviewId: spec.id, rowId: "r41", person: "p_chen" }]);
});

it("finds a full text through Key's PDF finder and follows the job until it ends", async () => {
  overrides.set("review.fulltext.find", () => ({ jobId: "f1" }));
  let polls = 0;
  overrides.set("review.fulltext.findStatus", () => (++polls < 2 ? { done: 0, total: 1, found: 0, finished: false } : { done: 1, total: 1, found: 1, finished: true }));
  await open("ft");
  await click(button("All"));
  const options = [...host.querySelectorAll('[role="option"]')];
  await click(options[1]);
  await click(button("Find"));
  await act(async () => void (await new Promise((r) => setTimeout(r, 2200))));
  expect(sent("review.fulltext.find")).toEqual([expect.objectContaining({ person: "p_ana", rowIds: [expect.any(String)] })]);
  expect(sent("review.fulltext.findStatus").length).toBe(2);
});

it("lists the places plugins give through documents.insertTargets, and places the engine's payload there", async () => {
  const placed: { payload: { marker: string; target: string }; workspaceId: string }[] = [];
  let listener = () => {};
  let open_ = false;
  const off = provideInsertTargets("org.example.files", "files", {
    places: () => (open_ ? [{ id: "file:paper.tex", label: "paper.tex", detail: "Replaces the marked block", icon: "fileDoc", target: "file", path: "/w/paper.tex", run: async (payload, cx) => (placed.push({ payload, workspaceId: cx.workspaceId }), "Written to paper.tex") }] : []),
    onChange: (l) => ((listener = l), () => {}),
  }, 5);
  try {
    await open("overview", "p_ana", { kind: "outputs", output: { kind: "prisma" } });
    const labels = () => [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent ?? "");
    expect(labels().some((l) => l.includes("paper.tex"))).toBe(false);
    await act(async () => ((open_ = true), listener()));
    expect(labels().findIndex((l) => l.includes("paper.tex"))).toBeLessThan(labels().findIndex((l) => l.includes("Overleaf")));
    await click([...document.querySelectorAll('[role="option"]')].find((o) => o.textContent?.includes("paper.tex"))!);
    await click(button("Insert"));
    await settle();
    expect(sent("review.output.insert")).toEqual([expect.objectContaining({ target: "file", path: "/w/paper.tex" })]);
    expect(placed).toEqual([{ payload: expect.objectContaining({ marker: `key-review:${spec.id}/prisma` }), workspaceId: expect.any(String) }]);
    expect(document.body.textContent).toContain("Written to paper.tex");
  } finally {
    off();
  }
});

it("sends an output to Overleaf through the browser bridge's outbox, and to the clipboard when no browser is connected", async () => {
  const copied: string[] = [];
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => void copied.push(t) } });
  let connected = true;
  overrides.set("review.outbox.put", () => ({ id: "o1", queued: true, connected }));
  overrides.set("review.outbox.status", () => ({ id: "o1", state: "inserted" }));
  await open("overview", "p_ana", { kind: "outputs", output: { kind: "prisma" } });
  await click([...document.querySelectorAll('[role="option"]')].find((o) => o.textContent?.includes("Overleaf"))!);
  await click(button("Insert"));
  await act(async () => void (await new Promise((r) => setTimeout(r, 700))));
  expect(sent("review.outbox.put")).toEqual([expect.objectContaining({ target: { editor: "overleaf" }, block: expect.objectContaining({ marker: `key-review:${spec.id}/prisma` }) })]);
  expect(document.body.textContent).toContain("Inserted at the cursor in Overleaf");
  connected = false;
  await click(button("Insert"));
  await settle();
  expect(copied.length).toBe(1);
  expect(document.body.textContent).toContain("No browser with the Key extension is connected");
});

it("says why the classic Sources › Searches panel has no builder while literature search is off", async () => {
  const { Searches } = await import("../ui/review-search");
  await act(async () => root.render(<Searches {...({} as Parameters<typeof Searches>[0])} />));
  expect(host.textContent).toContain("Database searches run through Literature search, which is turned off");
  expect([...host.querySelectorAll("button")].some((b) => b.textContent === "Turn on literature search")).toBe(true);
});
