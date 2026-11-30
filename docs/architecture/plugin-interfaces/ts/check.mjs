#!/usr/bin/env node
// Checks the TS types against the Rust-exported JSON Schema, and the example manifests
// against the schema. Run from the repository root:
//   node docs/architecture/plugin-interfaces/ts/check.mjs
// It borrows typescript and ajv from apps/key-office/node_modules (no install of its own).
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../../../..");
const require = createRequire(join(root, "apps/key-office/package.json"));
const ts = require("typescript");
const Ajv2020 = require("ajv/dist/2020").default;

const schema = JSON.parse(readFileSync(join(here, "../schema/key-plugin.schema.json"), "utf8"));
const problems = [];

// 1. Every example manifest validates against the schema.
const ajv = new Ajv2020({ allErrors: true, strict: false, validateFormats: false });
const validate = ajv.compile(schema);
const examples = join(here, "../examples");
for (const name of readdirSync(examples)) {
  const manifest = JSON.parse(readFileSync(join(examples, name, "manifest.json"), "utf8"));
  if (!validate(manifest)) problems.push(`${name}: ${ajv.errorsText(validate.errors)}`);
}

// 2. The TS declarations have the schema's shapes.
const source = ts.createSourceFile("index.ts", readFileSync(join(here, "src/index.ts"), "utf8"), ts.ScriptTarget.Latest, true);
const declared = new Map();
const members = node => Object.fromEntries(node.members.filter(ts.isPropertySignature).map(m => [m.name.getText(source).replace(/^"|"$/g, ""), !!m.questionToken]));
const literal = node => ts.isLiteralTypeNode(node) && ts.isStringLiteral(node.literal) ? node.literal.text : undefined;
source.forEachChild(node => {
  if (ts.isInterfaceDeclaration(node)) declared.set(node.name.text, { props: members(node) });
  if (ts.isTypeAliasDeclaration(node)) {
    const types = ts.isUnionTypeNode(node.type) ? node.type.types : [node.type];
    if (types.every(t => literal(t) !== undefined)) declared.set(node.name.text, { literals: types.map(literal).sort() });
    else if (types.every(t => ts.isTypeLiteralNode(t) && t.members.some(m => m.name?.getText(source) === "kind")))
      declared.set(node.name.text, { variants: Object.fromEntries(types.map(t => { const p = members(t); const tag = t.members.find(m => m.name?.getText(source) === "kind"); return [literal(tag.type), p]; })) });
  }
});

const required = def => Object.fromEntries(Object.keys(def.properties ?? {}).map(k => [k, !(def.required ?? []).includes(k)]));
const same = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
for (const [name, def] of Object.entries(schema.$defs)) {
  const mine = declared.get(name);
  if (!mine) { problems.push(`${name}: no TS declaration`); continue; }
  const consts = def.enum ?? (def.oneOf?.every(v => v.const !== undefined) ? def.oneOf.map(v => v.const) : undefined);
  if (def.properties) {
    if (!mine.props || !same(mine.props, required(def))) problems.push(`${name}: TS ${JSON.stringify(mine.props)} vs schema ${JSON.stringify(required(def))}`);
  } else if (consts) {
    if (JSON.stringify(mine.literals) !== JSON.stringify([...consts].sort())) problems.push(`${name}: TS ${mine.literals} vs schema ${consts}`);
  } else if (def.oneOf) {
    const variants = Object.fromEntries(def.oneOf.map(v => [v.properties.kind.const, required(v)]));
    if (!mine.variants || !same(Object.fromEntries(Object.entries(mine.variants).map(([k, v]) => [k, JSON.stringify(Object.entries(v).sort())])),
      Object.fromEntries(Object.entries(variants).map(([k, v]) => [k, JSON.stringify(Object.entries(v).sort())]))))
      problems.push(`${name}: TS variants ${JSON.stringify(mine.variants)} vs schema ${JSON.stringify(variants)}`);
  } else problems.push(`${name}: unchecked schema shape`);
}

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`ok: ${readdirSync(examples).length} example manifests valid, ${Object.keys(schema.$defs).length} shapes match`);
