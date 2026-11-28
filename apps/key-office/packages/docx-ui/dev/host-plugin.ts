// Starts key-docx-host with --dev-ws for the harness (or points it at KEY_DOCX_WS) and tells the
// page where it is at /__kdx/host.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { Plugin } from "vite";

export function hostPlugin(): Plugin {
  let child: ChildProcess | null = null;
  let status: { ws: string | null; binary: string | null; error?: string; log: string[] } = { ws: null, binary: null, log: [] };
  return {
    name: "key-docx-host",
    configureServer(server) {
      const external = process.env.KEY_DOCX_WS;
      const target = process.env.CARGO_TARGET_DIR ?? "/Users/jonas/Documents/GitHub/key-docx/target";
      const binary = process.env.KEY_DOCX_HOST ?? [resolve(target, "release/key-docx-host"), resolve(target, "debug/key-docx-host")].find((p) => existsSync(p)) ?? null;
      const port = Number(process.env.KEY_DOCX_WS_PORT ?? 47615);
      if (external) status = { ws: external, binary: null, log: [] };
      else if (binary && process.env.KEY_DOCX_MOCK !== "1") {
        status = { ws: `ws://127.0.0.1:${port}`, binary, log: [] };
        const start = () => {
          child = spawn(binary, ["--dev-ws", String(port)], { stdio: ["ignore", "pipe", "pipe"] });
          const keep = (b: Buffer) => {
            const line = b.toString().trimEnd();
            status.log.push(line);
            if (status.log.length > 200) status.log.shift();
            console.log(`[key-docx-host] ${line}`);
          };
          child.stdout?.on("data", keep);
          child.stderr?.on("data", keep);
          child.on("exit", (code) => {
            status.error = `host exited (${code})`;
            child = null;
          });
        };
        start();
        server.httpServer?.on("close", () => child?.kill());
        process.on("exit", () => child?.kill());
        for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
          process.once(sig, () => {
            child?.kill();
            process.exit(0);
          });
      } else status = { ws: null, binary: null, log: [], error: "no key-docx-host binary (build it, or set KEY_DOCX_HOST / KEY_DOCX_WS); using the mock host" };
      server.middlewares.use("/__kdx/host", (_req, res) => {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(status));
      });
    },
  };
}
