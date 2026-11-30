import { expect, it } from "vitest";
import fixtures from "../../../../../../../crates/key-plugin-api/tests/when-fixtures.json";
import { accepts, checkWhen, evalWhen, fromEqualities, type WhenContext } from "./when";

it("evaluates every shared when-condition fixture as key-plugin-api does", () => {
  for (const c of fixtures.cases as { when: string; context?: WhenContext; result?: boolean; error?: boolean }[]) {
    if (c.error) {
      expect(() => checkWhen(c.when), c.when).toThrow();
      expect(accepts(c.when, {}), c.when).toBe(false);
    } else expect(evalWhen(c.when, c.context ?? {}), `${c.when} ${JSON.stringify(c.context)}`).toBe(c.result);
  }
});

it("converts B1 equality objects exactly as When::from_equalities", () => {
  for (const c of fixtures.equalities as { object: Record<string, string | boolean>; when: string }[]) expect(fromEqualities(c.object)).toBe(c.when);
  expect(accepts(undefined, {})).toBe(true);
  expect(accepts(null, {})).toBe(true);
});
