// The layout model in TypeScript: the same closed sets as the kernel's (crates/key-plugin-api
// layout.rs), the columns' order (which the DOM, and so focus, follows) and the content chrome
// main and the renderer share.
import { describe, expect, it } from "vitest";
import { CLASSIC_LAYOUT, checkLayoutChoice, checkLayoutPatch, columns, groupChrome, normalLayout, type ShellLayout } from "./shell-layout";
import presets from "../../../../../../crates/key-plugin-api/src/key-layouts.json";

const with_ = (patch: Partial<ShellLayout>): ShellLayout => ({ ...CLASSIC_LAYOUT, ...patch });

describe("shell layout", () => {
  it("accepts only known options and values", () => {
    expect(checkLayoutPatch({ sidebar: "right", statusBar: false })).toEqual({ sidebar: "right", statusBar: false });
    for (const bad of [{ sidebar: "top" }, { inset: "13px" }, { rounding: 4 }, { width: 300 }, null, []]) expect(() => checkLayoutPatch(bad)).toThrow();
    expect(checkLayoutChoice({ preset: null, reset: true })).toEqual({ preset: null, reset: true });
    expect(checkLayoutChoice({ preset: "org.example.shelf/shelf" }).preset).toBe("org.example.shelf/shelf");
    expect(checkLayoutChoice({ activity: { order: ["org.key.library/inbox"], hidden: [] } }).activity?.order).toEqual(["org.key.library/inbox"]);
    for (const bad of [{ preset: "Focus Mode" }, { reset: "yes" }, { activity: { order: ["../x/y"] } }, { activity: { hidden: ["inbox"] } }, { other: 1 }]) expect(() => checkLayoutChoice(bad)).toThrow();
  });

  it("matches the kernel's presets and reads untrusted layouts safely", () => {
    for (const preset of presets as { layout?: unknown }[]) expect(() => checkLayoutPatch(preset.layout ?? {})).not.toThrow();
    expect(normalLayout({ sidebar: "right", tabs: "diagonal", extra: 1 })).toEqual(with_({ sidebar: "right" }));
    expect(normalLayout(undefined)).toEqual(CLASSIC_LAYOUT);
  });

  it("orders the window's columns as they are drawn", () => {
    expect(columns(CLASSIC_LAYOUT)).toEqual(["sidebar", "main"]);
    expect(columns(with_({ activityBar: "left" }))).toEqual(["activity", "sidebar", "main"]);
    expect(columns(with_({ tabs: "side" }))).toEqual(["sidebar", "tabs", "main"]);
    expect(columns(with_({ sidebar: "right", tabs: "side", activityBar: "right" }))).toEqual(["main", "tabs", "sidebar", "activity"]);
    expect(columns(with_({ sidebar: "hidden", tabs: "side", activityBar: "right" }))).toEqual(["tabs", "main", "activity"]);
    expect(columns(with_({ sidebar: "hidden" }))).toEqual(["main"]);
  });

  it("gives each group's content its strip, inset and corners from the scales", () => {
    expect(groupChrome(CLASSIC_LAYOUT)).toEqual({ strip: 40, inset: 0, radius: 0 });
    expect(groupChrome(with_({ titleBar: "compact" })).strip).toBe(32);
    // Floating tabs always sit on a card; rounding needs an inset.
    expect(groupChrome(with_({ tabStyle: "floating" }))).toEqual({ strip: 40, inset: 4, radius: 8 });
    expect(groupChrome(with_({ inset: "large", rounding: "large" }))).toEqual({ strip: 40, inset: 12, radius: 12 });
    expect(groupChrome(with_({ rounding: "large" })).radius).toBe(0);
  });
});
