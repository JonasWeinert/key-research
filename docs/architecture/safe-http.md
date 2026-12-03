# Safe HTTP (`key-safe-http`)

Every request Key's Rust code sends to the internet goes through `SafeHttpClient`
([`crates/key-safe-http`](../../crates/key-safe-http/src/lib.rs)). It is the kernel's
network layer ([plugins.md §1](plugins.md#every-current-area-mapped)); the `net` service
for plugins uses it too. How requests are ordered across features is in
[network.md](network.md).

## What it guarantees

| Area | Rule |
|---|---|
| Scope | a policy lists the hosts allowed (`ExactHostAllowlist`), the schemes (HTTPS unless granted) and the content types accepted |
| SSRF | localhost names and non-public addresses are refused; every hop resolves again and the transport connects only to the addresses checked (pinned), so DNS rebinding cannot reach this Mac or the LAN. Redirects are revalidated hop by hop (or handed back unread with manual redirects) and sensitive headers are dropped across origins |
| Bounds | request and response bytes, header bytes, redirects, resolve, connect and request timeouts; a response's size is checked again after decoding |
| Rate | per client: concurrency and requests per window. `HttpLimits.queue_timeout` (default zero: fail at once) lets a caller wait for a free slot instead |
| Cancellation | a `CancellationToken` is checked before DNS, before each hop, in gate and slot waits, and while the body streams |

## Priority, deadlines and time limits

A thread carries its network priority (`with_priority`, `current_priority`):
`Interactive` (the person clicked and waits), `High` (an open view needs it), `Normal` (the
default) and `Background` (bulk work). Code deep inside a library inherits it without
being passed it. Two optional bounds ride along:

- `with_deadline(instant)`: the latest moment a request may *start*. Gate waits never
  outlast it; without one, a gate waits at most 10 / 30 / 60 / 120 s by priority.
- `with_time_limit(instant)`: the moment a request must have *finished*. Each hop's
  resolve, connect and request timeouts shrink to what is left, and a spent limit fails
  with `Timeout` before anything is sent. It also sets the start deadline.

Nested scopes only ever tighten. `interactive_in_flight()` counts interactive requests
being sent or waited for; `InteractiveFlight::begin` lets other code count its own.

## Per-host gates

`gate_for_host` gives the shared scholarly APIs one `RequestGate` each, process-wide:
api.openalex.org (100 ms between requests), api.crossref.org (200 ms) and
api.semanticscholar.org (1.1 s). The client acquires it on every hop:

- waiters pass best priority first, first come first served within a priority, with the
  minimum interval between them; nothing sleeps while holding a lock;
- an answer is observed: a 429, or a 503 with `Retry-After`, starts a
  cooldown for every caller from `Retry-After` or a rate-limit reset header, capped at 60 s
  (`MAX_COOLDOWN`); a 429 without a hint backs
  off 2 s doubling to 32 s;
- a wait that would pass the deadline fails at once as `RateLimited { retry_after }`, so a
  click is never parked behind a long cooldown.

`Pacer` is the lock-free spacing primitive for callers' own politeness intervals (it
reserves a slot atomically and waits outside the lock).

## Connections

`ReqwestTransport` keeps pooled clients (at most 24, least recently used dropped), keyed
by host, port, the pinned address set and the connect timeout, so keep-alive connections
are reused while a different DNS answer gets a different client. Responses may be gzip
compressed (decoded with the size cap applied to the decoded bytes); Range requests ask
for identity so byte offsets stay true. `SystemResolver` caches answers for 30 s (256
names). `SafeHttpClient::shared(purpose, policy)` returns one client per purpose and
policy, so its concurrency and rate are shared by every caller of that feature.

## Testing

Tests use loopback mock servers and fake resolvers and transports only, never real APIs:
`client.rs` (gates, priority, deadlines, time limits, queueing, shared clients),
`gate.rs` (order, spacing, caps, cancellation, pacer contention) and `transport.rs`
(connection reuse, pinning, a changed address set, gzip, a gzip bomb, Range, the DNS cache).
