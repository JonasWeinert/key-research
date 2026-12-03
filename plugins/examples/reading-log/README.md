# Reading Log (example plugin)

A third-party Key plugin that uses every surface a sandboxed JS plugin has
(docs/architecture/plugins.md §4). Everything it does goes through the kernel as the caller
`plugin:com.example.reading-log`, and only as far as its manifest's permissions allow.

- **`key.data`**: reading sessions in its own `sessions` collection, the minutes read as a field
  on the source (queryable as *Minutes read*), and a rebuildable `stats` cache record. Held in
  the workspace's plugin store with a 1 MB quota.
- **`key.events`**: it subscribes to `library.sources.changed` (batched every 2 s) and publishes its
  own `com.example.reading-log.logged` facts.
- **`key.net.fetch`**: looks the selected source up on Crossref, the one host its `network`
  permission names; any other host is refused.
- **`key.settings`**: its daily goal (Settings › Reading Log), held by the kernel.
- **Panels** at every location: *Reading today* in the sidebar, *Reading log* in the inspector
  (the selected item's thumbnail through `Image src="item:…"`, its `ItemRow` and buttons that log
  time), *Reading sessions* in the bottom drawer, and *Crossref lookup* at the agent-sidebar edge.
- **A view**, *Reading dashboard*, opened from its sidebar row or the command palette.
- **A database column type**, *Reading time*, with a cell and an editor that commits its value.
- **A destructive call**: *Delete reading log…* runs `plugin.data.delete`, which Key asks about in
  its confirmation sheet every time.

Run it in developer mode:

```sh
node plugins/examples/reading-log/build.mjs
KEY_PLUGIN_DEV=$PWD/plugins/examples/reading-log npm run start -w @key/electron
```

The plugin-surfaces specimen (`apps/key-office/scripts/plugin-surfaces-specimen.cjs`) draws its
panels and the confirmation sheet in the shell, light and dark.
