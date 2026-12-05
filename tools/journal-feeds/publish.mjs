#!/usr/bin/env node
// Publishes data/journal-feeds/journal-feeds.json as the asset of the `journal-feeds` release on
// JonasWeinert/key-research, which Key downloads from
//   https://github.com/JonasWeinert/key-research/releases/download/journal-feeds/journal-feeds.json
//
//   node tools/journal-feeds/publish.mjs [--dry-run]
//
// Runs the schema check first (run `check.mjs --live` yourself before publishing), creates the
// release if it is missing (a prerelease, never marked latest, so it does not look like an app
// release) and uploads the file with --clobber. Needs `gh` signed in with write access.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { DEFAULT_FILE, validateSchema } from "./check.mjs";

const REPO = "JonasWeinert/key-research";
const TAG = "journal-feeds";
const TITLE = "Journal feed list";
const NOTES = [
  "Data, not an app release.",
  "",
  "`journal-feeds.json` is the list of publisher rules Key uses to find a journal's own RSS/Atom feed from its ISSN,",
  "so following a journal can check the journal's feed instead of querying OpenAlex each time.",
  "Key downloads this file at most once a week (and when you refresh it), keeps the last good copy, and validates",
  "every feed it derives before using it.",
  "",
  "Source and how to change it: data/journal-feeds/ in the Key repository. The asset is replaced in place on each update.",
].join("\n");

const dryRun = process.argv.includes("--dry-run");
const doc = JSON.parse(readFileSync(DEFAULT_FILE, "utf8"));
const errors = validateSchema(doc);
if (errors.length) {
  for (const e of errors) console.error(`schema: ${e}`);
  console.error("not published: fix the schema errors first");
  process.exit(1);
}
console.log(`schema ok: ${doc.publishers.length} rules, ${Object.keys(doc.journals ?? {}).length} overrides, updated ${doc.updated}`);

const run = (args) => {
  console.log(`$ gh ${args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(" ")}`);
  if (!dryRun) execFileSync("gh", args, { stdio: "inherit" });
};

const exists = spawnSync("gh", ["release", "view", TAG, "--repo", REPO, "--json", "tagName"], { encoding: "utf8" }).status === 0;
if (!exists) run(["release", "create", TAG, "--repo", REPO, "--title", TITLE, "--notes", NOTES, "--prerelease", "--latest=false"]);
run(["release", "upload", TAG, DEFAULT_FILE, "--repo", REPO, "--clobber"]);
console.log(dryRun ? "dry run: nothing published" : `published: https://github.com/${REPO}/releases/download/${TAG}/journal-feeds.json`);
