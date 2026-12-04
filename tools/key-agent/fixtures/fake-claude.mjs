#!/usr/bin/env node
// A scripted stand-in for the `claude` CLI in stream-json mode, for the tests of model
// and command lists, the snapshot hook and rewinds. It logs its arguments to
// $FAKE_CLAUDE_LOG, answers `initialize` with lists, and for each user message asks
// Key's PreToolUse hook (when Key set one), writes note.txt, then answers.
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

const args = process.argv.slice(2);
if (args[0] === "--version") {
  process.stdout.write("9.9.9 (fake)\n");
  process.exit(0);
}
if (process.env.FAKE_CLAUDE_LOG) appendFileSync(process.env.FAKE_CLAUDE_LOG, `${JSON.stringify(args)}\n`);
const send = (frame) => process.stdout.write(`${JSON.stringify(frame)}\n`);
let hooks = null;
let turns = 0;
const waiting = new Map();

createInterface({ input: process.stdin }).on("line", (line) => {
  const frame = JSON.parse(line);
  if (frame.type === "control_request" && frame.request.subtype === "initialize") {
    hooks = frame.request.hooks;
    send({
      type: "control_response",
      response: {
        subtype: "success",
        request_id: frame.request_id,
        response: {
          commands: [
            { name: "compact", description: "Clear history but keep a summary", argumentHint: "<instructions>" },
            { name: "review", description: "Review a pull request", argumentHint: "" },
          ],
          models: [
            { value: "default", displayName: "Default (recommended)", description: "Opus for complex work" },
            { value: "sonnet", displayName: "Sonnet", description: "Everyday tasks" },
          ],
        },
      },
    });
  } else if (frame.type === "control_response") {
    waiting.get(frame.response.request_id)?.();
  } else if (frame.type === "user") {
    turns += 1;
    const text = frame.message.content;
    const finish = () => {
      writeFileSync(join(process.cwd(), "note.txt"), `written by turn ${turns}\n`);
      send({ type: "assistant", uuid: `assistant-${turns}`, parent_tool_use_id: null, message: { id: `m${turns}`, content: [{ type: "text", text: `echo ${text}` }] } });
      send({ type: "result", subtype: "success", is_error: false, result: `echo ${text}` });
    };
    if (hooks?.PreToolUse) {
      const id = `hook-${turns}`;
      waiting.set(id, finish);
      send({
        type: "control_request",
        request_id: id,
        request: { subtype: "hook_callback", callback_id: hooks.PreToolUse[0].hookCallbackIds[0], tool_use_id: `tool-${turns}`, input: { hook_event_name: "PreToolUse", tool_name: "Write", tool_input: { file_path: join(process.cwd(), "note.txt"), content: "x" } } },
      });
    } else finish();
  }
});
