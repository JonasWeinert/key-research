import { describe, expect, it } from "vitest";
import type { FromPlugin, ToPlugin } from "./protocol";
import { fromBase64, runPlugin, toBase64, useCommitValue, type KeyApi } from "./runtime";
import { Button } from "./components";

function host() {
  const sent: FromPlugin[] = [];
  let listener: (m: ToPlugin) => void = () => {};
  runPluginOn = (definition) => runPlugin(definition, { post: (m) => sent.push(m), listen: (h) => { listener = h; } });
  return { sent, send: (m: ToPlugin) => listener(m) };
}
let runPluginOn: (definition: Parameters<typeof runPlugin>[0]) => void = () => {};
const tick = () => new Promise((r) => setTimeout(r, 0));
const calls = (sent: FromPlugin[]) => sent.filter((m): m is Extract<FromPlugin, { t: "call" }> => m.t === "call");

describe("the plugin's key API", () => {
  it("sends data, settings, events and net calls on the port, and decodes the reply", async () => {
    const h = host();
    let key!: KeyApi;
    runPluginOn({ activate: (k) => { key = k; } });
    h.send({ t: "activate", plugin: { id: "org.example.p", version: "1.0.0" } });
    await tick();
    void key.data.field.set("w1", { kind: "source", id: "s1" }, "minutes", 4, { expectedRevision: 0 });
    void key.data.record.put("w1", "notes", { text: "x" });
    void key.settings.set({ pace: "fast" });
    void key.events.publish("counted", { n: 1 }, "w1");
    const fetched = key.net.fetch("https://api.example.org/x", { method: "post", body: "hi" });
    await tick();
    const sent = calls(h.sent);
    expect(sent.map((c) => [c.method, c.params])).toEqual([
      ["data.field.set", { workspaceId: "w1", item: { kind: "source", id: "s1" }, field: "minutes", data: 4, expectedRevision: 0 }],
      ["data.record.put", { workspaceId: "w1", collection: "notes", data: { text: "x" } }],
      ["settings.set", { values: { pace: "fast" } }],
      ["events.publish", { name: "org.example.p.counted", data: { n: 1 }, workspaceId: "w1" }],
      ["net.fetch", { url: "https://api.example.org/x", method: "post", headers: {}, body: toBase64(new TextEncoder().encode("hi")) }],
    ]);
    h.send({ t: "reply", id: sent[4].id, ok: true, result: { status: 200, headers: [], body: toBase64(new TextEncoder().encode('{"ok":true}')) } });
    const response = await fetched;
    expect(response.status).toBe(200);
    expect(response.json()).toEqual({ ok: true });
  });

  it("refusals arrive as KeyErrors with the kernel's code", async () => {
    const h = host();
    let key!: KeyApi;
    runPluginOn({ activate: (k) => { key = k; } });
    h.send({ t: "activate", plugin: { id: "org.example.p", version: "1.0.0" } });
    await tick();
    const call = key.net.fetch("https://elsewhere.example.com/");
    await tick();
    h.send({ t: "reply", id: calls(h.sent)[0].id, ok: false, error: { code: "scope_denied", message: "not in the grant" } });
    await expect(call).rejects.toMatchObject({ name: "KeyError", code: "scope_denied" });
  });

  it("delivers subscribed facts to declared and added handlers, then answers", async () => {
    const h = host();
    const seen: string[] = [];
    runPluginOn({
      events: { "library.item.created": (e) => { seen.push(`declared ${e.seq}`); } },
      activate: (k) => { k.events.on("*", (e) => { seen.push(`any ${e.name}`); }); },
    });
    h.send({ t: "activate", plugin: { id: "org.example.p", version: "1.0.0" } });
    await tick();
    h.send({ t: "events", id: 7, events: [{ seq: 3, name: "library.item.created" }, { seq: 4, name: "note.changed" }] });
    await tick();
    expect(seen).toEqual(["declared 3", "any library.item.created", "any note.changed"]);
    expect(h.sent.at(-1)).toEqual({ t: "action.result", id: 7, ok: true, result: null });
  });

  it("an editor commits a value for its surface", async () => {
    const h = host();
    function Editor() {
      const commit = useCommitValue();
      return <Button title="Five" onPress={() => commit(5)} />;
    }
    runPluginOn({ surfaces: { Editor } });
    h.send({ t: "activate", plugin: { id: "org.example.p", version: "1.0.0" } });
    await tick();
    h.send({ t: "ui.mount", surface: "s1", render: "Editor", props: {} });
    await tick();
    const commit = h.sent.find((m) => m.t === "ui.commit") as Extract<FromPlugin, { t: "ui.commit" }>;
    const root = commit.patches[0] as unknown as { op: "root"; node: { props: { onPress: { $handler: string } } } };
    h.send({ t: "ui.event", surface: "s1", handler: root.node.props.onPress.$handler, args: [] });
    await tick();
    expect(h.sent.at(-1)).toEqual({ t: "ui.value", surface: "s1", value: 5, done: true });
  });

  it("base64 round-trips bytes", () => {
    for (const text of ["", "a", "ab", "abc", "Grüße ✓"]) {
      const bytes = new TextEncoder().encode(text);
      expect(new TextDecoder().decode(fromBase64(toBase64(bytes)))).toBe(text);
      expect(toBase64(bytes)).toBe(Buffer.from(bytes).toString("base64"));
    }
  });
});
