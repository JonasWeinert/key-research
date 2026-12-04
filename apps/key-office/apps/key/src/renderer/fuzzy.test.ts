import { expect, test } from "vitest";
import { commandScore } from "./fuzzy";

test("a command matches by its label's letters or its keywords as written", () => {
  const help = { label: "Help: Looking up details", keywords: "help metadata openalex crossref doi lookup update retraction icon favicon" };
  // "interaction" is only scattered across the keywords: no match.
  expect(commandScore("interaction", help)).toBeLessThan(0);
  expect(commandScore("crossref", help)).toBeGreaterThan(0);
  expect(commandScore("lkup", help)).toBeGreaterThan(0);
  expect(commandScore("cpy cit", { label: "Copy citation" })).toBeGreaterThan(0);
  expect(commandScore("Copy", { label: "Copy citation" })).toBeGreaterThan(commandScore("Copy", { label: "Paste", keywords: "copy clipboard" }));
});
