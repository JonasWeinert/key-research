# Clients for Key's local API

Thin clients for the local API (`docs/api/README.md`) in Python (`python/`, `key_api`), R
(`r/`, `keyapi`) and JavaScript (`js/`, `@key/api-client`). Each has a hand-written core (finding
Key, pairing, the workspace, `run`, server-sent events) and a generated wrapper for every action.

The wrappers come from `docs/api/catalogue.json`:

```sh
node apps/key-office/scripts/api-clients.mjs            # write them
node apps/key-office/scripts/api-clients.mjs --check    # fail when they are out of date
```

The merge gate regenerates the catalogue from the code and checks them (`api-clients`). The
OpenAPI description (`docs/api/openapi.json`) is generated with the reference by
`apps/key-office/scripts/generate-api-reference.mjs`. Tutorials: `docs/api/tutorials/`.
