// org.key.web in the renderer: the web reader's tab, its docked details panel, a browser tab's
// bar, Key Settings › Web & browser, and the seams the search page, the search picker, a source's
// page, notes and the PDF reader draw web search and saved pages through.
import { contributeView } from "../../../apps/key-office/apps/key/src/renderer/contributions/views";
import { WebPageReader } from "./WebPageReader";
import type { ContentSpec } from "../../../apps/key-office/apps/key/src/renderer/WorkspaceContent";
import { chromeStyle, contributeHost } from "../../../apps/key-office/apps/key/src/renderer/contributions/hosts";
import { WebReaderPanel, type WebPanelTab } from "./WebReaderPanel";
import { BrowserBar, type WebBarState } from "./BrowserBar";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { contributeSettingsPage } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import WebSearchSettings from "./WebSearchSettings";
import BrowserSettings from "./BrowserSettings";
import { errorText, openWebLink, useWebSearch, webTokenNote } from "./web-search";
import { useWebAdd, WebAddButton } from "./WebAddButton";
import WebResults, { copyCitation, WebPill } from "./WebResults";
import WebPreview from "./WebPreview";
import { EnginePicker } from "./web-engines";
import { shortAuthors, snippetOf } from "./web-hits";
import { focusWebPage, openWebPage, openWebSearchHit } from "./web-page-open";
import { SavePageOffer, saveSourceWebPage } from "./source-web-page";
import { WebPdfControl } from "./WebPdfControl";
import { webLinks } from "./web-links";
import { WebLinkSheet } from "./WebLinkSheet";
import type { WebLinksSeam, WebPageReaderSeam, WebReaderSeam, WebSearchSeam } from "./api";

const OWNER = "org.key.web";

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

// Key Settings › Web & browser: the web search providers and engines, then the browser. Right
// after Privacy & network, where the shell listed it before the package.
contributeSettingsPage(OWNER, "app", 2, { id: "web", label: "Web & browser", icon: "globe", after: "privacy", keywords: "web search providers semantic scholar crossref browsing data cookies sign-in passkey" }, ({ invoke, workspaceId, settings, onSettings, onSection }) =>
  invoke && settings && onSettings ? (
    <>
      <WebSearchSettings invoke={invoke} workspaceId={workspaceId} settings={settings} onSettings={onSettings} onOpenServices={onSection ? () => onSection("services") : undefined} />
      <BrowserSettings settings={settings} onSettings={onSettings} />
    </>
  ) : null,
);

provideSeam<WebSearchSeam>(OWNER, "org.key.web.search", { useWebSearch, useWebAdd, webTokenNote, openWebLink, errorText, WebPill, WebResults, WebPreview, WebAddButton, EnginePicker, copyCitation, snippetOf, shortAuthors });
provideSeam<WebReaderSeam>(OWNER, "org.key.web.reader", { openWebPage, openWebSearchHit, SavePageOffer, saveSourceWebPage, WebPdfControl });
// The saved page's reader for another plugin's pages (org.key.epub's books): its own HTML,
// anchors and reading mode, the same selection, highlights, find and reading mode.
provideSeam<WebPageReaderSeam>(OWNER, "org.key.web.pageReader", { WebPageReader, focusWebPage });
provideSeam<WebLinksSeam>(OWNER, "org.key.web.links", { ...webLinks, LinkSheet: WebLinkSheet });
