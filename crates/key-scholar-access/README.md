# key-scholar-access

Routing for reaching a scholarly article signed in through the reader's institution.
Given an article address and an institution, `routes` answers the ordered ways to open
it: the reader's saved library proxy, the registry's proxy for that institution, the
publisher's institutional sign-in address, and the plain address. The crate also
searches institutions (SeamlessAccess), resolves the first hop of a DOI link, and holds
the pause Key keeps between two fetches from the same publisher (`pace`).

The crate has no HTTP client and writes nothing to disk. Callers hand it a `Transport`
(a closure will do); the three requests it can make are named by `Endpoint`.

## Provenance

The routing modules (`auth`, `proxy`, `institution`, `registry`, the federation URL
generator call) and the data in `data/` are ported from the `scholarly-access` project.
The owner of that project has said that these routing modules and the proxy table are
their own work and may go into Key under the MIT licence.

The sign-in address formats in `data/publishers.json` come from the publisher and
federation documentation linked in each record's `source`.

Nothing here derives from that project's discovery, resolution, metadata or browser
code, and the `translators`, `selectors` and `pdf` fields of its publisher records were
dropped when the data was copied.

`pdf.rs` (the address of an article's PDF built from the address of its page) is Key's own:
each rule is a publisher's public address scheme, written from the publishers' sites and not
from that project's PDF discovery, which adapts Zotero's translators under the AGPL.

## Data

- `data/publishers.json`: platforms, their hosts and how each starts an institutional sign-in.
- `data/institution-proxies.json` (+ manifest): library proxy address templates by identity provider.
- `data/auth-checks.json`: dated sample observations of sign-in attempts. They are shown as
  evidence and never establish that a reader has access to a resource.
