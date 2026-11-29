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
     library's proxy, the publisher's institutional sign-in, the page as it is. A saved library
     proxy of Key's own (Settings › Library access) goes first.
   - The extension opens it in a background tab of a collapsed "Key" tab group, finds the PDF
     the page points to, hands the file to Key and closes the tab. Key attaches it to the source.
   - At most two ways are tried, and never a second after a refusal, a sign-in or a check.
Find PDF for a library source (`web_find_pdf`) and for a review's record (`web_find_pdf_for`)
share steps 1 and 2: one method in `main/web-search/index.ts` takes the host's answer through
the browser, and each caller only does what differs (attach to the source; hand the file to
the review).

3. **In Key's own browser**, as before, when no browser is connected or the browser brought
   nothing: the publisher's page opens and a PDF opened there is attached.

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
- A publisher that refuses a request is left alone for 15 minutes. One that asks for a sign-in
  or a check during a run over many sources is left alone for 5, and the run says so at its end.
  For a single source the person asked for, Key waits up to four minutes for them to sign in.
- The extension answers no sign-in and no check itself: those are the person's.

## The parts

| Part | Where | Notes |
| --- | --- | --- |
| Routing | `crates/key-scholar-access` (Rust, MIT) | Institution search (SeamlessAccess), 41 publishers' sign-in addresses, 340 library proxies, DOI first hop, pace. Host commands `web_access_institutions`, `web_access_routes`, `web_access_platforms`. |
| Bridge | `apps/key-office/apps/key/src/main/browser-bridge` | A server on `127.0.0.1:47615` that answers only a paired extension. |
| Extension | `apps/key-office/extensions/key-browser` | One source for Chromium browsers and Firefox. Shipped inside the app (`browser-extension/`) until it is in the stores. |
| Route | `apps/key-office/apps/key/src/main/access-route.ts` | Order of ways, pace, backing off. |
| Settings | `renderer/InstitutionalAccess.tsx`, `shared/access.ts` | Settings › Web & browser. |

## What was left out, on purpose

- **PDF discovery rules per publisher.** The project the routing came from adapted them from
  Zotero's translators (AGPL). They are not in Key. The extension finds a page's PDF by what
  pages commonly say about themselves (`citation_pdf_url`, an alternate link of type PDF, a
  link that plainly is the article's PDF): `extensions/key-browser/src/find-pdf.js`.
- **Cookie handoff** from the browser to Key, and **mirroring** a browser tab in Key. Tried;
  not part of this.

## Sign-ins are never proxied

A saved library proxy is not applied to an identity provider's page or to a publisher's
institutional sign-in address (`proxy-service.ts`, `signInAddress`, and the host's
`signInEndpoints`). Through a proxy the sign-in comes back to an address the institution did
not send it from, and fails ("stale request"). Imported proxy lists do contain such hosts.

## Phone passkeys: not in Key yet

Answering an institution's passkey sign-in with a phone inside Key's own browser was built and
worked, and is set aside: its transport library is MPL-2.0 (this repository keeps MPL crates
out of the build) and its authors describe that part as not reviewed for cryptographic
security. With a browser connected the person signs in there, where passkeys already work.

## Open

- The extension is installed by hand (load unpacked / temporary add-on). Store listings need
  the publisher accounts.
- The local channel is a token-paired port. Native messaging would remove the port.
