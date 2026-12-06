# @key/api-client (JavaScript)

A thin client for Key's local API (`docs/api/README.md`): finding Key, pairing, the workspace,
`run(name, params)`, server-sent events, and a typed method for every action, by namespace.
No dependencies (Node 18+).

```js
import { KeyClient } from "@key/api-client";

const key = await KeyClient.connect();      // the token from KEY_API_TOKEN
// await key.pair("My script");             // or ask Key for one; store it, Key shows it once
const hits = await key.library.sourceSearch({ text: "sleep", limit: 20 });
await key.run("library.source.get", { id: hits.hits[0].sourceId });
for await (const e of key.events()) console.log(e.event, e.data);
```

`src/actions.js` and `src/actions.d.ts` are generated from `docs/api/catalogue.json` by
`node apps/key-office/scripts/api-clients.mjs`: do not edit them. Tutorials: `docs/api/tutorials/`.
