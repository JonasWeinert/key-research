# Key workspace (npm)

The npm workspace Key's desktop app builds in. It holds:

| Path | What it is |
|---|---|
| `apps/key` (`@key/electron`) | The Key app: Electron main process, preload, React interface and smokes. See its [README](apps/key/README.md). |
| `packages/design-system` (`@key/design-system`) | Key's controls and `--key-ui-*` variables, adapted from beUI (MIT). |
| `tools/` | `gen-third-party-notices.mjs` (the app's acknowledgements) and `check-theme-colors.mjs`. |

The PDF reader the app hosts lives in `../../plugins/org.key.pdf/ui/reader` and is aliased as `@key-reader`.
The document editors are org.key.office's: `@key/docx-ui`, `@key/pptx-ui` and `@key/office-kit` live in
`../../plugins/org.key.office/ui` (aliased like the reader; their engine is `key-office-host`,
`plugins/org.key.office/crates/key-office`); `npm run dev:docx -w @key/electron` and `dev:pptx` run
them in a browser harness ([dev/README.md](../../plugins/org.key.office/ui/docx-ui/dev/README.md)).

```sh
npm install
npm run build        # the Key app
npm run start        # build and launch
npm test
npm run typecheck
npm run dist:mac     # unsigned Key.app in apps/key/release/mac-arm64
```

Rules for theming and builds are in [CLAUDE.md](CLAUDE.md). Licences: see `LICENSES.md` at the
repository root.
