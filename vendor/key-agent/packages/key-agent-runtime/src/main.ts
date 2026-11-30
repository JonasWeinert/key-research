// Headless entry Key starts and supervises: framed commands on stdin, replies and
// `agent.event` events on stdout. No sockets, no UI.
import { serveFrames } from "./frames.ts";
import { acpDriver } from "./providers/acp.ts";
import { claudeDriver } from "./providers/claude.ts";
import { codexDriver } from "./providers/codex.ts";
import { AgentRuntime } from "./runtime.ts";

const stdout = process.stdout;
// Anything else that writes to stdout would corrupt the frames.
console.log = console.info = console.debug = (...parts: unknown[]) => process.stderr.write(`${parts.join(" ")}\n`);

let emit: (event: string, result: unknown) => void = () => {};
const runtime = new AgentRuntime([codexDriver(), claudeDriver(), acpDriver()], (event) => emit("agent.event", event));
const server = serveFrames(process.stdin, stdout, (command, args) => runtime.handle(command, args));
emit = server.emit;

const exit = async () => {
  await runtime.shutdown();
  process.exit(0);
};
process.on("SIGTERM", exit);
process.on("SIGINT", exit);
void server.done.then(exit);
