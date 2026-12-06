# key-api (Python)

A thin client for Key's local API (`docs/api/README.md`): finding Key, pairing, the workspace,
`run(name, params)`, server-sent events, and a typed method for every action, by namespace.
Standard library only.

```sh
pip install ./packages/clients/python
```

```python
from key_api import Client

key = Client()                         # the token from KEY_API_TOKEN
# key.pair("My notebook")              # or ask Key for one; store it, Key shows it once
hits = key.library.source_search(text="sleep", limit=20)
key.run("library.source.get", id=hits["hits"][0]["sourceId"])
for event in key.events():             # change and action-result events
    print(event["event"], event["data"])
```

`key_api/_actions.py` is generated from `docs/api/catalogue.json` by
`node apps/key-office/scripts/api-clients.mjs`: do not edit it. Tutorials: `docs/api/tutorials/`.
