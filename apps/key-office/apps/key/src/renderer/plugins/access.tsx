// org.key.access in the renderer: the card that stands in for a browser tab's page when it asks
// for a passkey Key's browser cannot offer.
import { chromeStyle, contributeHost } from "../contributions/hosts";
import { SignInCard } from "../SignInCard";
import { shellUi } from "../actions-shell";
import { FIND_PDF_BANNER_HEIGHT, WEB_BAR_HEIGHT } from "../../shared/browser-layout";
import type { WebBarState } from "../../../../../../../plugins/org.key.web/ui/BrowserBar";

contributeHost("org.key.access", { id: "sign-in-card", slot: "web.chrome", order: 30 }, {
  render: ({ viewId, web, rect, task }) => {
    const state = web as unknown as WebBarState;
    const card = state.signin?.card?.stage.startsWith("passkey") ? undefined : state.signin?.card;
    if (!card) return null;
    const above = WEB_BAR_HEIGHT + (state.findPdf ? FIND_PDF_BANNER_HEIGHT : 0);
    return <SignInCard card={card} style={chromeStyle(rect, above, Math.max(0, rect.height - above))} onPage={(op, url) => task(() => shellUi.webPage(viewId, op, url))} />;
  },
});
