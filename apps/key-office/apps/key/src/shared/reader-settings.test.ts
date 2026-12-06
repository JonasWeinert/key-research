import { expect, it } from "vitest";
import { DEFAULT_READ_ALOUD, DEFAULT_READER, sanitizeReader } from "./reader-settings";
it("keeps today's reader behaviour for old settings files and drops unknown values", () => {
  expect(sanitizeReader(undefined)).toEqual(DEFAULT_READER);
  expect(sanitizeReader({ citationHover: "no", linkHighlights: 0, fit: "height" })).toEqual(DEFAULT_READER);
  expect(sanitizeReader({ citationHover: false, linkHighlights: false, fit: "page" })).toEqual({ citationHover: false, linkHighlights: false, fit: "page", readAloud: DEFAULT_READ_ALOUD });
});

it("keeps Read Aloud's choices within bounds", () => {
  const read = sanitizeReader({ readAloud: { voice: " Milena ", command: 7, rate: 9, skipHeadings: true, skipFootnotes: "no" } }).readAloud;
  expect(read).toEqual({ ...DEFAULT_READ_ALOUD, voice: "Milena", rate: 3, skipHeadings: true });
});
