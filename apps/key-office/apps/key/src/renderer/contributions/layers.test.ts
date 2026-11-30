// The layer lint (tools/check-layers.mjs): today's violations are warnings in a baseline that
// may only shrink. A new violation fails, and so does a baseline entry that no longer happens.
import { expect, it } from "vitest";
// @ts-expect-error -- a plain ES module script, also run as `npm run check:layers`.
import { checkLayers } from "../../../../../tools/check-layers.mjs";

it("adds no layer violation and keeps the baseline as small as the code allows", async () => {
  const { added, stale } = await checkLayers();
  expect({ added, stale }).toEqual({ added: [], stale: [] });
});
