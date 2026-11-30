# Reading Time (example plugin)

A third-party Key plugin written with `@key/plugin-ui`: React against Key's component kit,
run in a sandboxed worker, drawn natively by Key. It contributes

- an inspector section for sources (the estimate, a pace control and a Tag button), and
- an item context-menu action, *Tag by reading time*, whose handler calls the kernel's
  `library.source.get` and `library.source.tag` as the caller `plugin:com.example.reading-time`,
- a settings page (default pace, long-read threshold).

Run it in developer mode:

```sh
node plugins/examples/reading-time/build.mjs
KEY_PLUGIN_DEV=$PWD/plugins/examples/reading-time npm run start -w @key/electron
```
