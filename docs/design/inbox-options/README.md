# Inbox redesign: decisions

Status: **approved on 5 December 2026, not scheduled.** Implement only when asked.

- [index.html](index.html): a critique of today's Inbox, five options and the recommendation.
- [prototype.html](prototype.html): the approved design, clickable. It uses fake data, and its Stage
  and "Follows in" switches are only for the demo.

The problem: the Inbox (`plugins/org.key.library/ui/InboxPage.tsx`, fed by `org.key.feeds`) reads
like a log. You can't decide from a row, Add to library is hidden until a row is expanded, and
following happens in a modal of native menus.

## Approved

- **Frame: list plus reading pane.**
  - Rows show a kind badge, the title on up to two lines, the byline and venue, and a signal line
    (where it came from and how it fits your library).
  - The pane shows why the item came, "Fits your library" (the sources it cites as citation
    chips, shared authors, matching notes), the abstract with your terms marked, and PDF
    availability.
  - Below about 960px, rows expand in place instead.
- **Fits your library** is computed in the Rust kernel from local data, without AI. **Best
  first** sorts on it, under the headings "Fits your library" and "Everything else new".
  **Newest** groups by day.
- **Actions.**
  - There is one primary action, **Add to library**. It asks which collection the first time,
    then remembers, and a chevron changes it.
  - Save becomes **Later**, and Dismiss becomes **Done**. The views are New, Later and Done.
  - The keys stay as they are (`j k a s e u o x`, Space, ⌘A, ⇧↑↓), and **r** starts Review.
    Every action shows a confirmation with Undo, and ⌘Z undoes it too.
  - Key hints move into tooltips and one footer line.
- **Brief view and Review mode are always available**, however few items there are.
  - **Brief** groups items by what you follow, opens with what fits your library, offers "Done
    with these" per section, and folds low-signal batches into one line with "check less often".
  - **Review** shows one card at a time with Add, Later and Done, a progress bar, a list of
    decisions with undo, and Esc back to where you were.
- **Follows live in Key's own sidebar, nested under Inbox.**
  - They work like collections under Library: a disclosure arrow, then "Fits your library",
    then each follow, with unread counts and an amber dot when a check failed. A **+** appears
    when you hover the Inbox row.
  - There is no second sidebar column, no chips row and no title menu. Those were tried in the
    prototype and passed over.
- **A follow's settings live in its header.** That covers how often it checks, where its items
  go, pause, a 30-day record (arrived and kept), and failures with Try again. Rename, Unfollow,
  Check now and OPML export are in its ⋯ menu. This replaces the Feeds & alerts modal.
- **Following: one field for anything.**
  - Typing searches every kind at once: Person, Journal, Topic, Words (search alert),
    Citations (of a work or a collection you have), and Feed (when an address is pasted). Chips
    choose which kind to follow it as, and Tab cycles them. People come first when the input
    looks like a name.
  - Every result has a preview, whether or not it's in your library: an estimated rate, the
    last 12 weeks, last week's count and how many fit your library, and three sample works.
  - Tuning updates the estimate:
    - Words: search in titles, abstracts or full text, plus "narrow it" suggestions when the
      volume is high.
    - Person: only as first or last author.
    - Journal: research articles only.
    - Most kinds: "Only what fits my library".
  - How often it checks is suggested from the volume. A new follow opens with last week's items.
  - With the field empty, it suggests follows from your library. This is also the Day-one empty
    state.
- **Rule offers.** After repeated adds from one follow to one collection, the pane offers to send
  that follow's new items there. It's only ever an offer, and it can be undone.

Nothing is lost: see the "Nothing lost" table under Recommendation in [index.html](index.html).

## Needs, when built

- Library writes that record their author already appear in the agent decisions. Here, the
  record of adds per follow feeds rule offers and each follow's "kept" count.
- Volume estimates and previews need a per-source lookup of the last 30 days (OpenAlex, feeds),
  with caching and a rate limit.

Suggested order: rows and the reading pane with fit signals, then the Follow field, then follows
in the sidebar with headers, then Review, then Brief and rule offers.
