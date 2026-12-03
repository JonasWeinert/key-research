# Network: who goes first

What the person clicks goes ahead of background requests on the network, and is never
starved by them. Politeness toward the APIs is unchanged: the polite-pool `mailto`, the
per-host spacing and `Retry-After` (capped) hold at every priority. The mechanisms are in
[safe-http.md](safe-http.md); the app-wide rules around them are in
[plugins.md §2.9](plugins.md#ux-first-scheduling).

## Priorities by feature

| Feature | Priority | Bounds |
|---|---|---|
| DOI lookup the person clicked (key-reference `Urgent`) | Interactive | one attempt; Semantic Scholar's optional gap filling is skipped while its gate cools down after a 429, otherwise waits at most 1.5 s for its slot and must finish within 4 s (`with_time_limit`), then the OpenAlex or Crossref record shows alone |
| Reference work (key-reference executor) | by task: `Urgent` Interactive, `High` High, `Low` Background | title search two attempts for Urgent and High |
| Add by identifier (`web_search/identifiers.rs`) | Interactive unless the caller said | |
| Web search and Find PDF (`web_search/http.rs`) | High unless the caller said (batch Find PDF arrives as background) | Find PDF can be stopped through `web_search_cancel` (`find-pdf:<id>`): its download ends and nothing is attached |
| Update metadata, Check for retractions (key-metadata) | Interactive | one attempt, no background pacing; icons are fetched by a background queue; `store_refresh_progress` reports progress |
| Lookups run, retraction rechecks (key-metadata) | Background (`refresh_later` High) | each enrichment within its 15 s budget plus 5 s grace: a retry or pacing wait that would pass it gives up |
| Literature connectors | Interactive for a search the person ran, Background for saved-search runs | per-connector spacing reserved under the lock and slept outside it; the person's search takes the next slot |
| Feeds (`key-feeds` OpenAlex) | Background unless the caller said | |
| Model downloads (`key-models`) | a download the person asked for runs at the caller's priority and never pauses; automatic downloads Background, one at a time | an automatic download pauses between 4 MB ranges while an interactive request is in flight (up to 10 s at a time); `cancel(id)` stops a download at once, and asking again resumes after what arrived |
| Plugin `net.fetch` (key-plugin-host) | Normal | a plugin's hops in flight are cancelled when it is unloaded or turned off (`plugins.unload`, `plugins.set {enabled: false}`) |

## Shared clients

Each feature sends through one `SafeHttpClient::shared` client, so its concurrency and rate
cover every caller: reference metadata (8 at once, 600 a minute) and link previews (4, 120),
web search PDF, XML and JSON (6 each), feeds (2, 120 a minute), connectors (4), models (4).
They wait for a free slot (`queue_timeout`) rather than fail when a burst arrives.

## Known limits

- A plugin's `net.fetch` carries no deadline of its own yet: the hop's 30 s timeout bounds
  it. A `deadlineMs` would need main to send it.
- After skipping Semantic Scholar for a clicked DOI, its gap filling is not retried later
  in the background.
- The citation style download and the scholarly resolver keep their own timeouts (20 s,
  30 s) and cannot be cancelled by the caller.
