import { expect, it } from "vitest";
import { DEFAULT_READER, sanitizeReader } from "./reader-settings";
it("keeps today's reader behaviour for old settings files and drops unknown values", () => {
  expect(sanitizeReader(undefined)).toEqual(DEFAULT_READER);
  expect(sanitizeReader({ citationHover: "no", linkHighlights: 0, fit: "height" })).toEqual(DEFAULT_READER);
  expect(sanitizeReader({ citationHover: false, linkHighlights: false, fit: "page" })).toEqual({ citationHover: false, linkHighlights: false, fit: "page" });
});
