import { describe, expect, it } from "vitest";
import { useEffect, useState } from "react";
import { applyPatches } from "./diff";
import type { Node } from "./kit";
import type { FromPlugin, Patch, ToPlugin } from "./protocol";
import { createSurface } from "./reconciler";
import { runPlugin } from "./runtime";
import { Badge, Button, List, ListRow, Section, Stack, Text, TextField } from "./components";

function harness() {
  const commits: Patch[][] = [];
  const errors: string[] = [];
  let tree: Node | null = null;
  const surface = createSurface({
    commit: (patches) => { commits.push(patches); tree = applyPatches(tree, patches); },
    error: (e) => errors.push(String(e)),
  });
  return { surface, commits, errors, tree: () => tree };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("reconciler", () => {
  it("emits a kit tree with slots and handler ids", () => {
    const h = harness();
    h.surface.render(<Section title="Reading time" accessory={<Badge text="12 min" />}><Text>Hello</Text><Button title="Go" onPress={() => {}} /></Section>);
    expect(h.tree()).toEqual({
      component: "Section",
      props: { title: "Reading time" },
      children: [{ component: "Text", props: { text: "Hello" } }, { component: "Button", props: { title: "Go", onPress: { $handler: expect.any(String) } } }],
      slots: { accessory: [{ component: "Badge", props: { text: "12 min" } }] },
    });
    expect(h.surface.tree()).toEqual(h.tree());
  });

  it("sends only what changed, and nothing for a new closure", () => {
    const h = harness();
    const view = (n: number) => <Stack><Text text={`Count ${n}`} /><Button title="Add" onPress={() => n} /></Stack>;
    h.surface.render(view(1));
    h.surface.render(view(2));
    expect(h.commits[1]).toEqual([{ op: "props", path: [0], set: { text: "Count 2" }, unset: [] }]);
    h.surface.render(view(2));
    expect(h.commits).toHaveLength(2);
  });

  it("keeps keys, through the kit wrappers, and replaces a reordered list", () => {
    const h = harness();
    const rows = (ids: string[]) => <List selection="b">{ids.map((id) => <ListRow key={id} title={id.toUpperCase()} />)}</List>;
    h.surface.render(rows(["a", "b"]));
    expect(h.tree()!.children!.map((c) => c.key)).toEqual(["a", "b"]);
    h.surface.render(rows(["b", "a", "c"]));
    expect(h.commits[1]).toEqual([{ op: "children", path: [], children: [
      { component: "ListRow", key: "b", props: { title: "B" } },
      { component: "ListRow", key: "a", props: { title: "A" } },
      { component: "ListRow", key: "c", props: { title: "C" } },
    ] }]);
  });

  it("proxies events to the current handler, with hooks and state in the worker", () => {
    const h = harness();
    function Counter() {
      const [n, setN] = useState(0);
      const [text, setText] = useState("");
      return <Stack><Text text={`${n}:${text}`} /><Button title="Add" onPress={() => setN(n + 1)} /><TextField value={text} onChange={setText} /></Stack>;
    }
    h.surface.render(<Counter />);
    const handler = (i: number, prop: string) => ((h.tree()!.children![i].props![prop]) as { $handler: string }).$handler;
    h.surface.dispatch(handler(1, "onPress"), []);
    h.surface.dispatch(handler(1, "onPress"), []);
    h.surface.dispatch(handler(2, "onChange"), ["draft"]);
    expect(h.tree()!.children![0].props!.text).toBe("2:draft");
    expect(() => h.surface.dispatch("nope", [])).toThrow(/No handler/);
  });

  it("runs effects and their cleanup on unmount", async () => {
    const h = harness();
    const log: string[] = [];
    function Panel() {
      useEffect(() => { log.push("mounted"); return () => void log.push("cleaned"); }, []);
      return <Text text="x" />;
    }
    h.surface.render(<Panel />);
    await tick();
    h.surface.unmount();
    await tick();
    expect(log).toEqual(["mounted", "cleaned"]);
    expect(h.tree()).toBeNull();
    expect(h.commits.at(-1)).toEqual([{ op: "root", node: null }]);
  });

  it("refuses components, props and loose text outside the kit", () => {
    for (const element of [
      // @ts-expect-error not a kit component
      <div />,
      // @ts-expect-error not a kit prop
      <Button title="x" style="red" />,
      <Stack>{"loose text"}</Stack>,
    ]) {
      const h = harness();
      h.surface.render(element);
      expect(h.errors.length, String(element.type)).toBeGreaterThan(0);
      expect(h.tree()).toBeNull();
    }
  });
});

describe("runtime", () => {
  it("mounts surfaces, proxies events and runs actions over the channel", async () => {
    const sent: FromPlugin[] = [];
    let deliver!: (m: ToPlugin) => void;
    runPlugin({
      surfaces: { Hello: ({ name }: { name: string }) => <Text text={`Hello ${name}`} /> },
      actions: { echo: async (params: { word: string }, key) => { const r = await key.actions.run<string>("library.x", { w: params.word }); return `${r}!`; } },
    }, { post: (m) => sent.push(m), listen: (fn) => (deliver = fn) });
    deliver({ t: "activate", plugin: { id: "com.example.test", version: "1.0.0" } });
    await tick();
    expect(sent[0]).toMatchObject({ t: "ready", surfaces: ["Hello"], actions: ["echo"] });
    deliver({ t: "ui.mount", surface: "s1", render: "Hello", props: { name: "Ada" } });
    expect(sent.at(-1)).toEqual({ t: "ui.commit", surface: "s1", patches: [{ op: "root", node: { component: "Text", props: { text: "Hello Ada" } } }] });
    deliver({ t: "ui.update", surface: "s1", props: { name: "Bo" } });
    expect(sent.at(-1)).toMatchObject({ t: "ui.commit", patches: [{ op: "props", set: { text: "Hello Bo" } }] });
    deliver({ t: "action.run", id: 7, name: "echo", params: { word: "hi" } });
    await tick();
    const call = sent.at(-1) as Extract<FromPlugin, { t: "call" }>;
    expect(call).toMatchObject({ t: "call", method: "actions.run", params: { name: "library.x", params: { w: "hi" } } });
    deliver({ t: "reply", id: call.id, ok: true, result: "ok" });
    await tick();
    expect(sent.at(-1)).toEqual({ t: "action.result", id: 7, ok: true, result: "ok!" });
    deliver({ t: "ui.unmount", surface: "s1" });
    expect(sent.at(-1)).toEqual({ t: "ui.commit", surface: "s1", patches: [{ op: "root", node: null }] });
  });
});
