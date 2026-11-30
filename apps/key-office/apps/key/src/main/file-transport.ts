// Large text saves use the host's existing binary frame; the 1 MiB control frame
// must never contain the entire file or take down unrelated pending requests.
import type { InvokeOptions } from "./rust-bridge";
export function fileRequest(command: string, args: Record<string, unknown>, options?: InvokeOptions) {
  // A typed action's large parameters (a text save) travel the same way; the host turns
  // them back into JSON parameters before normalizing the action (actions::binary_params).
  if (command === "actions_run" && args.params && typeof args.params === "object") {
    const body = Buffer.from(JSON.stringify(args.params));
    if (body.length < 512 * 1024) return { args, options };
    if (body.length > 32 * 1024 * 1024) throw Error("Action parameters exceed the transport budget");
    const { params: _params, ...rest } = args;
    return { args: rest, options: { ...options, binary: body } };
  }
  if (command !== "file_text_save") return { args, options };
  const body = Buffer.from(JSON.stringify(args));
  if (body.length < 512 * 1024) return { args, options };
  if (body.length > 32 * 1024 * 1024) throw Error("Text save exceeds the transport budget");
  return { args: {}, options: { ...options, binary: body } };
}
