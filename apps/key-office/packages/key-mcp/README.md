# key-mcp

A stdio MCP proxy for a running Key app. Enable Key's local API and create a client in
**Key Settings → Local API**. Keep the token in the MCP client's secret/environment settings.

Run `node /absolute/path/to/bin/key-mcp.mjs` with Node 22 and these environment variables:

```text
KEY_API_URL=http://127.0.0.1:47616/mcp
KEY_WORKSPACE_ID=<one-workspace-id>
KEY_API_TOKEN=<token-from-Key-Settings>
```

The URL defaults to the one above. It must be HTTP on 127.0.0.1 with path `/mcp`, without
credentials, query parameters or fragments. The launcher takes no arguments and never starts
Key or an engine. Stdout is reserved for the official SDK's protocol. Diagnostics go to stderr
without including tokens or raw server errors. Closing stdin or SIGINT/SIGTERM closes the
proxy and HTTP client. The running app enforces scopes, ownership, validation and confirmation.

All catalogue tools and results are forwarded unchanged. See
[API scopes and reference](../../../../docs/api/README.md).

`npm test -w @key/key-mcp`, from `apps/key-office`, runs the official SDK on both sides of
stdio streams and an injected in-memory HTTP endpoint. Tests bind no socket and open no window.
The MIT official SDK is pinned to 1.32.2; its licence remains in the installed package and
packaged third-party notices.
