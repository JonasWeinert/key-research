import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

it("uses shared controls and human-facing errors in the user database UI", () => {
  const directory = join(process.cwd(), "src/renderer");
  const files = readdirSync(directory).filter(name => /^(UserDatabase|Database(?:Board|Calendar|Cell|Column|Formula|Layout|Progress|Relation|Rollup|Row|Select|SubItems|Timeline|ViewName))/.test(name) && name.endsWith(".tsx") && !name.includes(".test."));
  expect(files.length).toBeGreaterThan(10);
  for (const file of files) {
    const source = readFileSync(join(directory, file), "utf8");
    expect(source, file).not.toMatch(/<(?:button|input|select)\b|String\(error\)/);
  }
});
