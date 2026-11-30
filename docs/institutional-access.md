# Institutional access: PDFs through your library

How Key gets an article's PDF when no open-access copy exists, and where each part lives.
Decided 29 November 2026, after a round of throwaway experiments (a patched Electron, a
picture mirror and a DOM mirror of a browser tab were tried and dropped).

## What happens on Find PDF

1. **The library host's chain** (`crates/key-desktop-host/src/web_search/find_pdf.rs`): the
   stored open-access link, OpenAlex, Unpaywall, arXiv, PubMed Central. Unchanged.
2. **Through the person's browser**, when that chain answers "the PDF is behind the publisher's
   page" and a browser with the Key extension is connected (`main/access-route.ts`):
   - The library host routes the address (`web_access_routes`, crate `key-scholar-access`): a
     DOI is resolved one hop to the publisher, and the ways there are listed in order: the
     library's proxy, the publisher's institutional sign-in, the page as it is. Key's own
     browser tries the page as it is first, off screen, and the person's own proxy from
     Zotero goes before the host's ways (both below).
   - The extension opens it in a background tab of a collapsed "Key" tab group, finds the PDF
     the page points to, hands the file to Key and closes the tab. Key attaches it to the source.
   - At most two ways are tried, and never a second after a refusal, a sign-in or a check.
   - **When the page needs the person** (a sign-in, a check that they are human, a click
     through to the PDF on a page that does not show it by itself), the tab stays open and
     Key says so in a notice that stays until it is over, with a button that brings that tab
     forward in the browser. A PDF reached there, or in a tab opened from there, is the job's.
     For one article the person asked for, Key waits ten minutes; in a run over many, three
     minutes for a sign-in or a check, and a page without a PDF ends the job at once.
Find PDF for a library source (`web_find_pdf`) and for a review's record (`web_find_pdf_for`)
share steps 1 and 2: one method in `main/web-search/index.ts` takes the host's answer through
the browser, and each caller only does what differs (attach to the source; hand the file to
the review).

3. **In Key's own browser**, when no browser is connected or the browser brought nothing: the
   publisher's page opens as it is, and a PDF opened there is attached. That works where the
   page needs no library sign-in (on campus, open access).

## Why the browser

Some publishers refuse Key's built-in browser outright (ScienceDirect answers every request
with a flat refusal, on any route and after a successful institutional sign-in). The person's
own browser is accepted, is already signed in to the library, and has the passkey and password
manager support the built-in browser lacks.

## Pace, and backing off

Fetching many articles from one publisher quickly is what publishers treat as systematic
downloading; the usual answer is to suspend the library's access for everyone.

- Between two fetches from the same publisher Key waits a random time within a range:
  2–3 seconds, 5–7 for Elsevier, or what Settings say, per publisher
  (`key_scholar_access::pace`, kept by `main/browser-bridge/pace.ts`).
- One fetch at a time.
- A publisher that refuses a request is left alone for 15 minutes. One whose sign-in or check
  nobody answered during a run over many sources is left alone for 5, and the run says so at
  its end.
- The extension answers no sign-in and no check itself: those are the person's.

## The parts

| Part | Where | Notes |
| --- | --- | --- |
| Routing | `crates/key-scholar-access` (Rust, MIT) | Institution search (SeamlessAccess), 41 publishers' sign-in addresses, 340 library proxies, DOI first hop, pace. Host commands `web_access_institutions`, `web_access_routes`, `web_access_platforms`. |
| Bridge | `apps/key-office/apps/key/src/main/browser-bridge` | A server on `127.0.0.1:47615` that answers only a paired extension. |
| Extension | `apps/key-office/extensions/key-browser` | One source for Chromium browsers and Firefox. Shipped inside the app (`browser-extension/`) until it is in the stores. |
| Route | `apps/key-office/apps/key/src/main/access-route.ts` | Order of ways, pace, backing off. |
| Settings | `renderer/InstitutionalAccess.tsx`, `shared/access.ts` | Settings › Library access: the institution, the browser extension, the pauses. |

## What was left out, on purpose

- **PDF discovery rules per publisher.** The project the routing came from adapted them from
  Zotero's translators (AGPL). They are not in Key. The extension finds a page's PDF by what
  pages commonly say about themselves (`citation_pdf_url`, an alternate link of type PDF, a
  link that plainly is the article's PDF): `extensions/key-browser/src/find-pdf.js`.
- **Cookie handoff** from the browser to Key, and **mirroring** a browser tab in Key. Tried;
  not part of this.

## Library proxies: kept for the links, not for Key's own browser

Key's own browser used to send pages through a saved library proxy (EZproxy, OpenAthens) and
learn per network when that was needed. That routing is off (decided 29 November 2026): the
proxy service runs as a store only (`new ProxyService(path, false)`), no tab is watched and no
page or download is rerouted, and its settings and browser-bar notices are not shown.

The proxies themselves are still needed, to build the address Find PDF opens in the person's
browser. They come from two places, in this order:

1. **The person's own**, imported read-only from Zotero and its browser connector
   (`proxy-import.ts`): looked for shortly after Key starts, again with each Zotero sync, and
   on request in Settings. Used first for the sites they cover.
2. **The institution's**, from the lookup (`key-scholar-access`' registry).

Still in the tree from the old routing and now unused: the per-network learning
(`access.ts`, `access-state.ts`), the redirect and notice code in `proxy-service.ts`, the
browser bar's proxy notices, and `scripts/smoke-proxies.cjs`.

## Key's own browser first, quietly

Before the person's browser is used, Key's own browser tries the page as it is, off screen
(`BrowserService.downloadPdf`, 25 seconds at most): on the library's network, and for what is
open after all, the page gives its PDF and nothing else is needed. No tab is opened and nothing
is left behind when it brings no PDF. It is paced like any other fetch, and skipped for
publishers that refuse Key's browser whatever the network (Elsevier), so those get one request
per article, not two.

It runs whether or not a browser is connected, and through no proxy and no sign-in. Where the
site's addresses give the PDF's own address (`key-scholar-access` `direct_pdf`: Wiley's
`/doi/pdfdirect/…`, Springer's `/content/pdf/….pdf`, the `/doi/pdf/…` of the Atypon sites and
so on), that address is asked first and the page second. The library host's open-access chain
uses the same rules for an open copy it knows only by its page.

## In the person's browser: the page, then the PDF

The extension opens the article's page first (that is what sets up the session), follows the
PDF the page points to, and, when the page points to none, asks once for the PDF's own
address on the site the tab is on (so through a library proxy that rewrites hosts as well).
It sends Key the article's page as it stands. When no PDF comes, Key keeps that page as the
source's page: its HTML is shown off screen with its scripts taken out and refused
(`BrowserService.snapshotOf`), saved like any page Key loads itself, and made the source's
full text (`FindPdfPages.keep`, `saveAsFullText`). A review's record keeps no page this way.

The one exception is a cited work opened from the reader (In library, on a work without a
PDF): its page opens in a tab at once and says the PDF is being looked for; with the PDF the
tab becomes its reader, and when the whole way brings none the publisher's page opens in
Key's browser in its place. Both only while the person is still on that tab.

Two more ways in from the reader open the article's page in a Key tab at once, with a banner
that says Key is finding the PDF, and fetch it in the background (`readSource`, `readArticle`
in `main/index.ts`): a work just added to the library from a citation card or the References
tab, and a work opened by its DOI link that is in no library. When the PDF comes the tab
becomes its reader (the library's for an added work; a PDF kept from the web otherwise, with
Add to library there). When none comes the tab stays on the page, where a PDF the person
opens is taken as usual. A PDF they got on that page meanwhile is not attached a second time.

Otherwise Find PDF opens no tab by itself any more. The search runs in the background; when it ends on
the publisher's page the source's page and the notice offer **Open page**, which opens it in
a Key tab where a PDF the person opens is attached to the source. What needs the person is
said by the system's notifications: a sign-in or a check in their browser (a click brings
that tab forward), and a page saved because no PDF came (a click brings Key forward).

A browser set to download PDFs instead of showing them also saves what Key fetches through it
to the person's Downloads folder. Key reads that one setting from the browser's profile
(`main/browser-bridge/pdf-setting.ts`: Chromium's `plugins.always_open_pdf_externally`,
Firefox's handler for `application/pdf`), going by the profile that has Key's extension when
that can be told. Settings › Library access then says so under the browser, with the address
of the setting to copy, and the notice after such a fetch mentions the extra copy.

With no browser connected the route then answers `not-connected`: the publisher's page opens
in a Key tab as before, and Key offers its browser extension (the source's page, the notice
after Find PDF). When a tab in the person's browser needs them and Key is not the app in
front, the system's notification says so too; a click brings that tab forward.

## Connecting a browser

Settings › Library access has one button per browser. It opens Key's own page in that browser
(`/pair/<code>` on the bridge), which says what the extension is for, gives the install steps
for that kind of browser with a button that shows the extension's folder in Finder, and turns
to "Connected" by itself once the extension is there.

## Phone passkeys: not in Key yet

Answering an institution's passkey sign-in with a phone inside Key's own browser was built and
worked, and is set aside: its transport library is MPL-2.0 (this repository keeps MPL crates
out of the build) and its authors describe that part as not reviewed for cryptographic
security. With a browser connected the person signs in there, where passkeys already work.

## Open

- The extension is installed by hand (load unpacked / temporary add-on). Store listings need
  the publisher accounts.
- The local channel is a token-paired port. Native messaging would remove the port.
