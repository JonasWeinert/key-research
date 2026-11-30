// Large text saves use the host's existing binary frame; the 1 MiB control frame
// must never contain the entire file or take down unrelated pending requests.
import type { InvokeOptions } from "./rust-bridge";
export function fileRequest(command: string, args: Record<string, unknown>, options?: InvokeOptions) {
  if (command !== "file_text_save") return { args, options };
  const body = Buffer.from(JSON.stringify(args));
  if (body.length < 512 * 1024) return { args, options };
  if (body.length > 32 * 1024 * 1024) throw Error("Text save exceeds the transport budget");
  return { args: {}, options: { ...options, binary: body } };
}
