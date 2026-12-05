# Journal feed list

`journal-feeds.json` tells Key where a journal's own RSS/Atom feed lives, so a journal follow can
check that feed (a conditional GET that usually answers 304) instead of querying OpenAlex on every
check. It holds URL patterns only, no journal content.

The file is **not bundled into the app**. It is published as the asset `journal-feeds.json` of the
`journal-feeds` release on JonasWeinert/key-research:

    https://github.com/JonasWeinert/key-research/releases/download/journal-feeds/journal-feeds.json

## How Key uses it

- Key fetches the list at most once a week, and on demand (action `feeds.journalFeeds.refresh`),
  with a conditional GET. It keeps the last good copy when a fetch fails or the file does not
  validate.
- For a followed journal, Key tries in order: a per-ISSN override in `journals`, then the publisher
  rules (first rule that matches and can build a URL), then Wikidata (P1019 web feed by ISSN).
- A rule matches when one `match.publisher` name equals the OpenAlex `host_organization_name`
  (case-insensitive) or one `match.homepage` string is part of the OpenAlex `homepage_url`. A rule
  whose `{code}` cannot be derived from the homepage is skipped. Order matters: `cell-press` comes
  before `elsevier`, `nature` before `springer`. Code patterns must compile with Rust's regex crate (RE2 syntax): no lookaround or backreferences; `check.mjs` rejects them.
- Every candidate feed is validated before use: its items' DOIs must belong to the followed
  journal in OpenAlex. If nothing validates, or the feed fails later, the follow keeps checking
  OpenAlex.

## Format (version 1)

```jsonc
{
  "version": 1,
  "updated": "YYYY-MM-DD",
  "publishers": [
    {
      "id": "wiley",                                   // lower-case, unique
      "name": "Wiley",
      "match": { "publisher": ["Wiley", ...], "homepage": ["wiley.com"] },
      "feed": "https://onlinelibrary.wiley.com/feed/{issn_nodash}/most-recent",
      "issn": "electronic",                            // print | electronic | any: which ISSN the feed wants; try the others if absent
      "code": { "from": "homepage", "pattern": "..." },// optional: regex with one capture group, gives {code}
      "identifies": "doi",                             // optional, default doi: how items name their journal (doi | pii | link | issn | title)
      "note": "...",                                   // optional: quirks worth knowing
      "verified": "YYYY-MM-DD",
      "example": { "issn": "1326-5377", "feed": "https://onlinelibrary.wiley.com/feed/13265377/most-recent" }
    }
  ],
  "journals": { "0140-6736": "https://www.thelancet.com/rssfeed/lancet_current.xml" }
}
```

Placeholders: `{issn}` (with hyphen), `{issn_nodash}`, `{code}`.

`identifies` describes the feed's items. `doi`: items carry DOIs. `pii`: Elsevier links carry a PII
(`S` + print ISSN without hyphen + ...). `link`: no DOI, but the article link maps to one (JMIR:
`.../e12345` is `10.2196/12345`). `issn`: no DOIs, the feed carries the ISSN. `title`: only the
channel title names the journal (IEEE).

## Adding or changing a rule

1. Find how OpenAlex describes the publisher's journals:
   `https://api.openalex.org/sources?filter=issn:XXXX-XXXX` gives `host_organization_name` and
   `homepage_url`. Use those exact names in `match.publisher`.
2. Find the feed URL shape on the publisher's site and write the template. If it needs a journal
   code, add a `code.pattern` that pulls it from `homepage_url`.
3. Fetch the feed for at least two journals with Key's User-Agent
   (`Key/0.1 (feed reader; +https://github.com/key-app)`); some publishers block browser-like or
   unknown agents. Check that it parses as RSS/Atom and that its items belong to that journal.
4. Set `verified` to today and `example` to a journal whose OpenAlex homepage yields the code.
5. Use `journals` only for big journals no rule can reach (code not derivable, flagship feeds with
   their own URL). Add both the print and electronic ISSN.
6. Bump `updated`, run the checks below, then publish.

Left out on 2026-12-05 because they could not be verified: ACS, RSC, Annual Reviews, PeerJ,
Hindawi, Oxford University Press, Cambridge University Press, Karger, Emerald, Thieme (bot
challenge or 403 for non-browser clients); MDPI (`https://www.mdpi.com/rss/journal/{code}`, code
from `mdpi\.com/journal/([a-z0-9-]+)`, worked once, then the whole site answered 403); De Gruyter
Brill (no journal feeds found); JAMA specialty journals and The BMJ itself (feed ids not
derivable; JAMA and JAMA Network Open are overrides).

## Checking and publishing

    node tools/journal-feeds/check.mjs            # schema only
    node tools/journal-feeds/check.mjs --live     # also re-verifies every rule's example feed
    node tools/journal-feeds/check.mjs --all      # --live plus every journals override
    node tools/journal-feeds/check.mjs --live --only wiley,sage

    node tools/journal-feeds/publish.mjs --dry-run
    node tools/journal-feeds/publish.mjs          # needs gh with write access to key-research

`publish.mjs` runs the schema check, creates the `journal-feeds` release if it is missing (a
prerelease, not marked latest, so it is not mistaken for an app release) and uploads the file with
`--clobber`. Publishing is done by the maintainer, not automatically.
