// @vitest-environment jsdom
// The `hosts` point: app-level hosts in their slot and order (and gone when their plugin is
// switched off), a reader's docked panel from the first host that takes it, a browser tab's chrome
// in order, and the window drop target.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { ContributedHosts, contributeHost, contributeWindowDrop, DockedPanel, WebChrome, windowDropFor } from "./hosts";
import { kernelPlugins, resetPluginsForTest } from "./lifecycle";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
const removers: (() => void)[] = [];
afterEach(() => {
  removers.splice(0).forEach((remove) => remove());
  resetPluginsForTest();
  document.body.innerHTML = "";
});
const render = async (node: React.ReactNode) => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  return { host, root };
};
const cx = { invoke: (async () => undefined) as never, workspaceId: "w", workspaces: [] };

it("mounts app hosts in their slot, in order, while their plugin runs", async () => {
  removers.push(
    contributeHost("org.key.review", { id: "b", slot: "app.start", order: 20 }, { render: ({ workspaceId }) => <i>review {workspaceId}</i> }),
    contributeHost("org.key.library", { id: "a", slot: "app.start", order: 10 }, { render: () => <i>library</i> }),
    contributeHost("org.key.files", { id: "c", slot: "app.end", order: 10 }, { render: () => <i>files</i> }),
  );
  const { host } = await render(<ContributedHosts slot="app.start" cx={cx} />);
  expect(host.textContent).toBe("libraryreview w");
  await act(async () => void (await kernelPlugins.setEnabled({ pluginId: "org.key.review", enabled: false })));
  expect(host.textContent).toBe("library");
});

it("draws a docked panel with the first host that takes the reader, else the details alone", async () => {
  const details = <p>details</p>;
  const dock = (section: string) => ({ viewId: "p", readerId: "r", host: { section }, tab: undefined, details, invoke: cx.invoke, onTab() {}, onPopOut() {}, onClose() {} });
  const { host, root } = await render(<DockedPanel cx={dock("webpage")} />);
  expect(host.textContent).toBe("details");
  removers.push(
    contributeHost("org.key.pdf", { id: "reader", slot: "pane.dock", order: 100 }, { render: (d) => <b>pdf {d.details}</b> }),
    contributeHost("org.key.web", { id: "web", slot: "pane.dock", order: 10 }, { accepts: (d) => d.host?.section === "webpage", render: () => <b>web</b> }),
  );
  await act(async () => root.render(<DockedPanel cx={dock("webpage")} />));
  expect(host.textContent).toBe("web");
  await act(async () => root.render(<DockedPanel cx={dock("source")} />));
  expect(host.textContent).toBe("pdf details");
});

it("draws a browser tab's chrome in order, at the page's place", async () => {
  removers.push(
    contributeHost("org.key.access", { id: "card", slot: "web.chrome", order: 30 }, { render: ({ web }) => (web.signin ? <span>card</span> : null) }),
    contributeHost("org.key.web", { id: "bar", slot: "web.chrome", order: 10 }, { render: ({ rect }) => <span>bar@{rect.top}</span> }),
  );
  const chrome = (web: Record<string, unknown>) => ({ viewId: "v", web, rect: { left: 0, top: 44, width: 800, height: 600 }, task() {}, history: async () => undefined });
  const { host, root } = await render(<WebChrome cx={chrome({})} />);
  expect(host.textContent).toBe("bar@44");
  await act(async () => root.render(<WebChrome cx={chrome({ signin: {} })} />));
  expect(host.textContent).toBe("bar@44card");
});

it("finds the window drop target that takes a drag", () => {
  const data = (types: string[]) => ({ types }) as unknown as DataTransfer;
  expect(windowDropFor(data(["Files"]))).toBeUndefined();
  const dropped: string[] = [];
  removers.push(contributeWindowDrop("org.key.files", { id: "files", order: 100 }, { kind: (d) => (d?.types.includes("Files") ? "inbox" : false), drop: (_cx, d) => dropped.push(d.types.join()) }));
  expect(windowDropFor(data(["text/plain"]))).toBeUndefined();
  const found = windowDropFor(data(["Files"]))!;
  expect(found.kind).toBe("inbox");
  found.binding.drop({ ...cx, workspaceId: "w" }, data(["Files"]), { alwaysAsk: false });
  expect(dropped).toEqual(["Files"]);
});
