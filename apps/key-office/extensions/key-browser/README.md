# Key browser extension

Lets Key fetch an article's PDF through your own browser (Chrome, Edge, Brave and other
Chromium browsers, and Firefox), where you are signed in to your library and publishers accept
the browser. Key asks; the extension opens the article in a background tab inside a collapsed
"Key" tab group, finds its PDF, hands the file to Key on this computer and closes the tab.

One source for both browsers (`src/`), two manifests. `node build.mjs` writes `dist/chrome` and
`dist/firefox`; `node --test` runs the tests of the PDF-link finder.

## How it talks to Key

Key's main process listens on `127.0.0.1:47615` (`apps/key/src/main/browser-bridge`). Nothing
leaves this computer.

- **Pairing.** Key opens `http://127.0.0.1:47615/pair/<one-time code>` in the browser. The
  extension's content script (`pair.js`, that address only) reads the token on that page and
  keeps it. Every later request carries it (`Authorization: Bearer …`); Key answers nothing
  without it, and refuses requests that come from a web page.
- **Jobs.** The extension keeps one request to `/next` open (answered with a job, or empty
  after 20 seconds), so Key never has to open an address in the browser, which would bring the
  browser forward. An alarm restarts that loop after the browser stopped the worker.
- **A job** is `{ id, url }`: an article's address, already routed through the library's proxy
  or the publisher's institutional sign-in by Key. The extension reports what happens
  (`/status/<id>`) and posts the PDF (`/result/<id>`): in Firefox the very bytes the tab
  received, in Chromium a second fetch with the browser's cookies.

## What it does not do

It does not read or send your cookies, history or other tabs, and it acts only on the tabs it
opened for Key. It needs access to all sites because publishers and library proxies are many.
A page that asks for a sign-in or a check is left open in the Key group for you to finish; the
extension does not answer those.
