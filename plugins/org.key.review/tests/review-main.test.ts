// Review v2's main half beyond the AI steps: full texts found in bulk through Key's PDF finder
// (attached through the host's engine commands), and outputs handed to the browser extension
// through the bridge's outbox.
import { expect, it, vi } from "vitest";

it("finds full texts in bulk and hands outputs to the browser", async () => {
  const { MainPlugins } = await import("../../../apps/key-office/apps/key/src/main/app-plugins");
  const { default: review, FIND_PDF, OUTBOX } = await import("../main/plugin");
  const rows = [
    { id: "r1", title: "Walking trial", doi: "10.1/w", state: "need" },
    { id: "r2", title: "Cycling trial", doi: "10.1/c", state: "need" },
    { id: "r3", title: "Yoga trial", doi: null, state: "have" },
  ];
  const invoke = vi.fn(async (_workspace: string, command: string) => (command === "review_fulltext_list" ? { rows } : {}));
  const finder = { findPdfFor: vi.fn(async (args: { doi?: string }) => (args.doi === "10.1/w" ? { status: "downloaded", path: "/tmp/job/Article.pdf" } : { status: "browser", url: "https://publisher.example/c" })) };
  const items = new Map<string, { id: string; state: "pending" | "inserted" | "failed" | "expired" }>();
  const outbox = { put: vi.fn((item: { block: Record<string, unknown> }) => { const id = `o${items.size + 1}`; items.set(id, { id, state: "pending" }); return { id, queued: true, connected: !!item.block }; }), status: (id: string) => items.get(id) };
  const plugins = new MainPlugins([review]);
  plugins.provideHost(FIND_PDF, finder);
  plugins.provideHost(OUTBOX, outbox);
  await plugins.activate(() => ({ invoke }) as never);
  const { jobId } = (await plugins.runAction("review.fulltext.find", { workspaceId: "w1", reviewId: "rv1", person: "ann" })) as { jobId: string };
  let status: { finished: boolean; found: number; total: number; pages: Record<string, string> };
  do status = (await plugins.runAction("review.fulltext.findStatus", { workspaceId: "w1", jobId })) as typeof status;
  while (!status.finished);
  expect(status).toMatchObject({ total: 2, done: 2, found: 1, pages: { r2: "https://publisher.example/c" } });
  expect(invoke).toHaveBeenCalledWith("w1", "review_fulltext_attach", expect.objectContaining({ reviewId: "rv1", recordId: "r1", path: "/tmp/job/Article.pdf", ownedTemp: true, actor: "ann" }));
  expect(invoke).toHaveBeenCalledWith("w1", "review_fulltext_set", expect.objectContaining({ recordId: "r2", status: "sought" }));
  expect(finder.findPdfFor).toHaveBeenCalledTimes(2);
  // A finished job is forgotten once read.
  await expect(plugins.runAction("review.fulltext.findStatus", { workspaceId: "w1", jobId })).rejects.toThrow("No such finding job");
  // Outputs into the outbox and their delivery state.
  const block = { latex: "% key-review:rv1/prisma", marker: "key-review:rv1/prisma", link: "key://review/rv1/output/prisma" };
  const put = (await plugins.runAction("review.outbox.put", { workspaceId: "w1", block, target: { editor: "overleaf" } })) as { id: string };
  expect(outbox.put).toHaveBeenCalledWith({ block, target: { editor: "overleaf" } });
  expect(await plugins.runAction("review.outbox.status", { workspaceId: "w1", id: put.id })).toEqual({ id: "o1", state: "pending" });
  await expect(plugins.runAction("review.outbox.status", { workspaceId: "w1", id: "nope" })).rejects.toThrow("No such output");
  await plugins.stop();
});
