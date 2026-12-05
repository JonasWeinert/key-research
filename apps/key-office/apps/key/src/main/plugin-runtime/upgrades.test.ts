import { describe, expect, it, vi } from "vitest";
import { KernelGate } from "../kernel/gate";
import { PluginDataUpgrades, type UpgradeRuntime } from "./upgrades";

/** A workspace host's two upgrade commands over rows in memory (the store's logic is key-store's
 *  `pending_plugin_upgrades` / `apply_plugin_upgrades`, tested there). */
function host(version: number, rows: { row: number; v: number; data: unknown }[]) {
  const invoke = vi.fn(async (_ws: string, command: string, args: Record<string, unknown>): Promise<never> => {
    if (command === "store_plugin_data_upgrade_pending") {
      const after = (args.after as { field: number } | undefined)?.field ?? 0;
      const old = rows.filter((r) => r.v < version && r.row > after);
      const page = old.slice(0, Number(args.limit));
      const next = { field: page.at(-1)?.row ?? after, record: 0 };
      return { plugin: args.plugin, version, records: page.map((r) => ({ table: "field", row: r.row, v: r.v, revision: 1, data: r.data })), next, remaining: old.length - page.length } as never;
    }
    const values = args.values as { row: number; data?: unknown; error?: string }[];
    let upgraded = 0, failed = 0;
    for (const value of values) {
      const row = rows.find((r) => r.row === value.row)!;
      if (value.error !== undefined) { failed++; continue; }
      Object.assign(row, { v: args.version, data: value.data });
      upgraded++;
    }
    return { upgraded, failed, stale: 0, remaining: rows.filter((r) => r.v < version).length } as never;
  });
  return { invoke, rows };
}

describe("plugin data upgrades through the plugin's runtime", () => {
  const runtime: UpgradeRuntime = {
    owns: (id) => id === "com.example.p",
    upgradeRecord: vi.fn(async (_id: string, version: number, value: unknown) => {
      if ((value as { refuse?: boolean }).refuse) throw new Error("cannot");
      return { ...(value as object), [`v${version + 1}`]: true };
    }),
  };

  it("takes each old value one step at a time to the current version and writes it back", async () => {
    const { invoke, rows } = host(3, [{ row: 1, v: 1, data: { a: 1 } }, { row: 2, v: 2, data: { b: 1 } }, { row: 3, v: 1, data: { refuse: true } }, { row: 4, v: 3, data: { c: 1 } }]);
    const upgrades = new PluginDataUpgrades({ invoke, runtimes: () => [runtime] });
    const progress = await upgrades.run("com.example.p", "w1");
    expect(progress).toMatchObject({ upgraded: 2, failed: 1 });
    expect(rows.map((r) => [r.v, r.data])).toEqual([[3, { a: 1, v2: true, v3: true }], [3, { b: 1, v3: true }], [1, { refuse: true }], [3, { c: 1 }]]);
    const apply = invoke.mock.calls.find(([, command]) => command === "store_plugin_data_upgrade_apply")!;
    expect(apply[2]).toMatchObject({ plugin: "com.example.p", version: 3, values: [{ row: 1, v: 1 }, { row: 2, v: 2 }, { row: 3, v: 1, error: "cannot" }] });
  });

  it("pages past values its runtime failed", async () => {
    const rows = Array.from({ length: 250 }, (_, i) => ({ row: i + 1, v: 1, data: i === 0 ? { refuse: true } : { i } }));
    const { invoke } = host(2, rows);
    const progress = await new PluginDataUpgrades({ invoke, runtimes: () => [runtime] }).run("com.example.p", "w1");
    expect(progress).toMatchObject({ upgraded: 249, failed: 1, remaining: 0 });
  });

  it("runs once before a plugin's first data call in a workspace, through the gate", async () => {
    const { invoke, rows } = host(2, [{ row: 1, v: 1, data: {} }]);
    const upgrades = new PluginDataUpgrades({ invoke, runtimes: () => [runtime] });
    const catalogue = { replyAs: vi.fn(async () => ({ ok: true, result: rows[0].data })), useRuntime: vi.fn(), useHooks: vi.fn(), decide: vi.fn(), reply: vi.fn() };
    const gate = new KernelGate(catalogue as never);
    gate.useDataUpgrades((p, w) => upgrades.ensure(p, w));
    const caller = { kind: "plugin" as const, pluginId: "com.example.p" };
    expect(await gate.reply(caller, "plugin.data.record.get", { workspaceId: "w1", collection: "c", id: "x" })).toEqual({ ok: true, result: { v2: true } });
    await gate.reply(caller, "plugin.data.record.get", { workspaceId: "w1", collection: "c", id: "x" });
    await gate.reply(caller, "library.source.get", { workspaceId: "w1", id: "s" });
    expect(invoke.mock.calls.filter(([, c]) => c === "store_plugin_data_upgrade_pending")).toHaveLength(1);
    // A plugin no runtime runs yet is tried again on its next call.
    const none = new PluginDataUpgrades({ invoke, runtimes: () => [] });
    rows[0].v = 1;
    await none.ensure("com.example.p", "w1");
    await none.ensure("com.example.p", "w1");
    expect(invoke.mock.calls.filter(([, c]) => c === "store_plugin_data_upgrade_pending")).toHaveLength(3);
  });
});
