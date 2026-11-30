// org.key.web in the renderer: the web reader's tab, its docked details panel and a browser
// tab's bar.
import { contributeView } from "../contributions/views";
import { WebPageReader } from "../WebPageReader";
import type { ContentSpec } from "../WorkspaceContent";
import { chromeStyle, contributeHost } from "../contributions/hosts";
import { WebReaderPanel, type WebPanelTab } from "../WebReaderPanel";
import { BrowserBar, type WebBarState } from "../BrowserBar";
import { shellUi } from "../actions-shell";
import { provideSeam } from "../contributions/seams";

contributeView<ContentSpec & { panelTab?: string }>("org.key.web", { id: "webpage", title: "Web page", icon: "globe", opens: [], ui: { kind: "native", component: "webpage" } }, ({ invoke, workspaceId, viewId, spec }) =>
  spec.sourceId && <WebPageReader invoke={invoke} workspaceId={workspaceId} sourceId={spec.sourceId} viewId={viewId} panelTab={spec.panelTab as "details" | undefined} />,
);

// A web page reader's panel: its details, highlights and references.
contributeHost("org.key.web", { id: "web-reader-panel", slot: "pane.dock", order: 10 }, {
  accepts: ({ host }) => host?.section === "webpage" && !!host.workspaceId && !!host.sourceId,
  render: (cx) => (
    <WebReaderPanel
      invoke={cx.invoke}
      viewId={cx.viewId}
      readerId={cx.readerId}
      workspaceId={cx.host!.workspaceId!}
      sourceId={cx.host!.sourceId!}
      tab={(cx.tab as WebPanelTab) ?? "details"}
      details={cx.details}
      onTab={cx.onTab}
      onPopOut={cx.onPopOut}
      onClose={cx.onClose}
    />
  ),
});
// A browser tab's bar, above its page.
contributeHost("org.key.web", { id: "browser-bar", slot: "web.chrome", order: 10 }, {
  render: ({ viewId, web, rect, task, history }) => (
    <BrowserBar state={web as unknown as WebBarState} viewId={viewId} style={chromeStyle(rect)} onStep={(step) => task(() => history(step))} onPage={(op) => task(() => shellUi.webPage(viewId, op))} />
  ),
});

/** `org.key.web.browserBar`: the browser's bar, for a browser placed inside another view (a
 *  review's full-text pane). */
export interface WebBrowserBar {
  BrowserBar: typeof BrowserBar;
}
provideSeam<WebBrowserBar>("org.key.web", "org.key.web.browserBar", { BrowserBar });
