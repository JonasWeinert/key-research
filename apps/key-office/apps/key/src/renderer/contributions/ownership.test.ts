// @vitest-environment jsdom
// B1 item 19: every action, command, component (source file) and crate is owned by exactly one
// first-party manifest (plugins/first-party), and every contribution's owner is one of them.
import { expect, it } from "vitest";
// @ts-expect-error -- a plain ES module script, shared with `node scripts/ownership.mjs`.
import { componentFiles, crateNames, inventoried, loadManifests, ownership } from "../../../../../scripts/ownership.mjs";
import { uiActionSpecs } from "../../shared/actions-ui";
import { COMMAND_DEFAULTS } from "../commands/catalog";
import { vimCommandSpecs } from "../vim/controller";
import { menus } from "./menus";
import { inspectorSections } from "./inspector";
import { views } from "./views";
import { shareTargets } from "../share/registry";
import { installShareProviders } from "../share/providers";
import { settingsPages } from "../settings-catalog";
import { sidebar } from "./sidebar";
import { statusItems } from "./status";
import { hosts, windowDrops } from "./hosts";
import { columnTypes } from "./column-types";

interface Manifest { id: string; layer: string; owns?: Record<string, string[]> }

// Loading every plugin module takes more than vitest's 5 s default on a busy machine.
it("owns every action, command, component and crate exactly once", { timeout: 120_000 }, async () => {
  // The first-party contributions register when their modules load.
  await Promise.all([import("../item-menu"), import("../Inspector")]);
  await import("../plugin-index");
  installShareProviders();
  const manifests = (await loadManifests()) as Manifest[];
  const listed = await inventoried();
  const contributed = menus.all().map((m) => m.data.action);
  const report = ownership(manifests, {
    actions: [...listed.actions, ...uiActionSpecs().map((s) => s.name)],
    commands: [...listed.commands, ...Object.keys(COMMAND_DEFAULTS), ...vimCommandSpecs().map((s) => s.id), ...contributed],
    paths: await componentFiles(),
    crates: await crateNames(),
  });
  expect(report).toEqual({
    unowned: { actions: [], commands: [], paths: [], crates: [] },
    doubly: { actions: [], commands: [], paths: [], crates: [] },
  });
  const ids = new Set(manifests.map((m) => m.id));
  const points = [menus, inspectorSections, views, shareTargets, settingsPages, sidebar, statusItems, hosts, windowDrops, columnTypes] as const;
  const strangers = points.flatMap((point) => point.all().filter((c) => !ids.has(c.owner)).map((c) => `${point.id}: ${c.owner}`));
  expect(strangers).toEqual([]);
  // Kernel and shell are the two always-on manifests; every other one can be switched off.
  expect(manifests.filter((m) => m.layer === "kernel" || m.layer === "shell").map((m) => m.id)).toEqual(["org.key.kernel", "org.key.shell"]);
});
