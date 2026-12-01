// org.key.access in the renderer (docs/architecture/plugin-packages.md): loaded by the shell from
// the packages' ui/index.tsx, never imported. Everything it shows is a contribution: Settings ›
// Library access, the card that stands in for a browser tab's page when it asks for a passkey
// Key's browser cannot offer, and the notice that a PDF fetched through the person's browser
// waits for them there. Switched off, every one of them goes at once and comes back when it is
// switched on.
import { createElement, useEffect } from "react";
import { chromeStyle, contributeHost } from "../../../apps/key-office/apps/key/src/renderer/contributions/hosts";
import { contributeSettingsPage } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { endToast, stayingToast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { FIND_PDF_BANNER_HEIGHT, WEB_BAR_HEIGHT } from "../../../apps/key-office/apps/key/src/shared/browser-layout";
import type { WebBarState } from "../../../apps/key-office/apps/key/src/renderer/BrowserBar";
import { SignInCard } from "./SignInCard";
import { InstitutionalAccess } from "./InstitutionalAccess";
import { accessAction } from "./actions";

const OWNER = "org.key.access";

contributeSettingsPage(
  OWNER,
  "app",
  2,
  // Where the shell had it: after Web & browser, before Services & API keys.
  { id: "access", label: "Library access", icon: "institution", after: "web", keywords: "institution university library access proxy ezproxy openathens full text browser extension chrome firefox edge connect find pdf publisher elsevier pause interval" },
  ({ workspaceId, settings, onSettings }) => (workspaceId && settings && onSettings ? createElement(InstitutionalAccess, { workspaceId, settings, onSettings }) : null),
);

contributeHost(OWNER, { id: "sign-in-card", slot: "web.chrome", order: 30 }, {
  render: ({ viewId, web, rect, task }) => {
    const state = web as unknown as WebBarState;
    const card = state.signin?.card?.stage.startsWith("passkey") ? undefined : state.signin?.card;
    if (!card) return null;
    const above = WEB_BAR_HEIGHT + (state.findPdf ? FIND_PDF_BANNER_HEIGHT : 0);
    return <SignInCard card={card} style={chromeStyle(rect, above, Math.max(0, rect.height - above))} onPage={(op, url) => task(() => shellUi.webPage(viewId, op, url))} />;
  },
});

/** A PDF fetched through the person's browser waits for them there (a sign-in, a check, a click
 *  through to the PDF): said in the window until it is over, with the way to that tab. */
function NeedsYou({ workspaceId }: { workspaceId?: string }) {
  useEffect(
    () =>
      (window as unknown as { key: { on(event: string, cb: (v: unknown) => void): () => void } }).key.on("access-needs-you", (value) => {
        const need = value as { jobId: string; over?: boolean; what?: "sign-in" | "check" | "page"; host?: string; title?: string; browser?: { name: string } };
        const name = `access:${need.jobId}`;
        if (need.over) return endToast(name);
        const browser = need.browser?.name ?? "your browser";
        const article = need.title ? `“${need.title.length > 60 ? `${need.title.slice(0, 58)}…` : need.title}”` : "this article";
        const what = need.what === "check" ? `${need.host || "The site"} wants to check that you are human` : need.what === "page" ? `${need.host || "The page"} does not show the PDF by itself: open it there` : `Sign in${need.host ? ` at ${need.host}` : ""}`;
        stayingToast(name, `${what} in ${browser} to get ${article}.`, { label: `Show in ${browser}`, run: () => void (workspaceId ? accessAction("access.browser.show", { workspaceId, jobId: need.jobId }).catch(() => undefined) : undefined) });
      }),
    [workspaceId],
  );
  return null;
}
contributeHost(OWNER, { id: "needs-you", slot: "app.end", order: 90 }, { render: ({ workspaceId }) => <NeedsYou workspaceId={workspaceId} /> });
