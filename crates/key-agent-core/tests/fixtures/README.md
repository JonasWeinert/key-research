# Discovery fixtures

`discovery.json` exercises the original Office shape plus view and selection relevance.
`b2-discovery.json` is an unmodified subset of Key's own B2 contract, desktop and main
fixtures at `2b3ce9314e04ad40b047d38991193ac03fa325f0` (`wave/b2-api`). It retains the exact `target`, `contexts`,
`kinds` and JSON Schemas. It is captured here so this stream tests headlessly before
B2 is merged, without copying or changing the implementation in another worktree.

B2 scope contexts `workspace` and `window` are not view names. An office kind is a
document kind; a desktop/main `library` kind is not. These distinctions are covered
by the selector tests. B2 still owns schema validation, external mutation policy,
credentials and resource confinement at dispatch.
