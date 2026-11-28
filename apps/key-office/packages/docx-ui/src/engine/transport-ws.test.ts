import { describe, expect, it } from "vitest";
import { decodeFrame, encodeFrame } from "./transport-ws";

describe("frames", () => {
  it("round-trips a header and binary body", () => {
    const body = new Uint8Array([1, 2, 3, 4, 5]);
    const frame = encodeFrame({ id: 7, command: "render.tile", args: { page: 1 } }, body);
    const len = new DataView(frame.buffer).getUint32(0, true);
    const header = JSON.parse(new TextDecoder().decode(frame.subarray(4, 4 + len)));
    expect(header).toEqual({ id: 7, command: "render.tile", args: { page: 1 }, binaryLength: 5 });
    const decoded = decodeFrame(frame);
    expect(decoded.header.id).toBe(7);
    expect([...decoded.binary!]).toEqual([1, 2, 3, 4, 5]);
  });
  it("reads large JSON results from the body", () => {
    const json = new TextEncoder().encode(JSON.stringify({ big: [1, 2, 3] }));
    const head = new TextEncoder().encode(JSON.stringify({ id: 3, ok: true, json: true, binaryLength: json.byteLength }));
    const frame = new Uint8Array(4 + head.byteLength + json.byteLength);
    new DataView(frame.buffer).setUint32(0, head.byteLength, true);
    frame.set(head, 4);
    frame.set(json, 4 + head.byteLength);
    const { header, binary } = decodeFrame(frame.buffer);
    expect(header.result).toEqual({ big: [1, 2, 3] });
    expect(binary).toBeUndefined();
  });
  it("rejects truncated frames", () => {
    const f = new Uint8Array([200, 0, 0, 0, 1]);
    expect(() => decodeFrame(f)).toThrow();
  });
});
