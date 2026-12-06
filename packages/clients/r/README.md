# keyapi (R)

A thin client for Key's local API (`docs/api/README.md`): finding Key, pairing, the workspace,
`key_run()`, server-sent events, and a function for every action (`key_<namespace>_<action>()`).
Needs httr2 (≥ 1.1.0) and jsonlite.

```r
# install.packages("packages/clients/r", repos = NULL, type = "source")
library(keyapi)
key <- key_client()                    # the token from KEY_API_TOKEN
# key_pair(key, "My analysis")         # or ask Key for one; store it, Key shows it once
hits <- key_library_source_search(key, text = "sleep", limit = 20)
key_run(key, "library.source.get", list(id = hits$hits$sourceId[[1]]))
```

`R/actions.R` and `NAMESPACE` are generated from `docs/api/catalogue.json` by
`node apps/key-office/scripts/api-clients.mjs`: do not edit them. Tutorials: `docs/api/tutorials/`.
