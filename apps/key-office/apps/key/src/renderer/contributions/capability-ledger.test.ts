// @vitest-environment jsdom
// The capability ledger's runtime half (scripts/capability-ledger.mjs): every contribution
// point's entries, the UI action specs and the shell's commands, as they register when every
// first-party plugin module loads (as the ownership test loads them). With
// KEY_LEDGER_RUNTIME_OUT set it writes them there for the ledger script; otherwise it checks the
// checked-in ledger still lists all of them (a stale ledger fails here too).
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { uiActionSpecs } from "../../shared/actions-ui";
import { COMMAND_DEFAULTS } from "../commands/catalog";
import { vimCommandSpecs } from "../vim/controller";
import { installShareProviders } from "../share/providers";
import { contributionPoints } from "./registry";
import { menus } from "./menus";

const sorted = (pairs: [string, string][]) => Object.fromEntries([...pairs].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

it("lists every runtime capability in the capability ledger", { timeout: 120_000 }, async () => {
  await Promise.all([import("../item-menu"), import("../Inspector"), import("../settings-catalog")]);
  await import("../plugin-index");
  installShareProviders();
  const contributions: [string, string][] = [];
  for (const point of contributionPoints()) for (const entry of point.registered()) contributions.push([`${point.id}:${point.keyOf(entry.data)}`, entry.owner]);
  const runtime = {
    contributions: sorted(contributions),
    uiActions: sorted(uiActionSpecs().map((s) => [s.name, "org.key.shell"])),
    commands: sorted([
      ...Object.keys(COMMAND_DEFAULTS).map((id): [string, string] => [id, "org.key.shell"]),
      ...vimCommandSpecs().map((s): [string, string] => [s.id, "org.key.shell"]),
      ...menus.registered().map((m): [string, string] => [m.data.action, m.owner]),
    ]),
  };
  const out = process.env.KEY_LEDGER_RUNTIME_OUT;
  if (out) {
    writeFileSync(out, JSON.stringify(runtime));
    return;
  }
  const ledger = JSON.parse(readFileSync(resolve(__dirname, "../../../../../../../docs/program/capability-ledger.json"), "utf8")) as { sections: Record<string, Record<string, string>> };
  for (const [name, entries] of Object.entries(runtime)) {
    const missing = Object.keys(entries).filter((id) => !(id in (ledger.sections[name] ?? {})));
    expect(missing, `${name} not in docs/program/capability-ledger.json: run node apps/key-office/scripts/capability-ledger.mjs --write`).toEqual([]);
  }
});
