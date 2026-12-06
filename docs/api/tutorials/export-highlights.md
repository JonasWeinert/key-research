# Export a source's highlights (JavaScript)

Write a source's highlights and comments to a Markdown file.

```sh
npm install ./packages/clients/js
```

```js
import { writeFile } from "node:fs/promises";
import { KeyClient } from "@key/api-client";

const key = await KeyClient.connect();            // finds Key; the token from KEY_API_TOKEN
if (!key.token) await key.pair("Highlights export"); // Key asks you to allow it; store the token

// Find the source.
const { hits } = await key.library.sourceSearch({ text: "Walker sleep memory", limit: 1 });
const source = await key.library.sourceGet({ id: hits[0].sourceId });

// Its highlights, in their stored order: text, colour, comment and where they are.
const highlights = await key.annotation.highlightList({ hash: source.id });

const lines = [`# ${hits[0].title}`, ""];
for (const h of highlights) {
  const page = h.anchor?.pages?.[0]?.page;
  lines.push(`> ${h.text.trim()}${page !== undefined ? ` (p. ${page + 1})` : ""}`);
  if (h.comment) lines.push("", h.comment);
  lines.push("");
}
await writeFile("highlights.md", lines.join("\n"));
```

The wrappers are typed: in TypeScript (or an editor that reads `.d.ts`), `key.library.` lists every
library action with its parameters and result. `key.run("annotation.highlight.list", {...})` calls
any action by name.
