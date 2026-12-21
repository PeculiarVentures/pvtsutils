import { afterEach, describe, expect, it, vi } from "vitest";

import { binary, utf16 } from "./index.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("binary.encode", () => {
  it("encodes one or two full chunks", () => {
    const bytes = new Uint8Array(8192 * 2 + 2);
    const view = bytes.subarray(1, -1);
    view.fill(0x80, 0, 8192).fill(0xff, 8192);

    const firstChunk = "\x80".repeat(8192);
    expect(binary.encode(view.subarray(0, 8192))).toBe(firstChunk);
    expect(binary.encode(view)).toBe(firstChunk + "\xff".repeat(8192));
  });

  it("encodes all byte values in a large offset range without Buffer", () => {
    vi.stubGlobal("Buffer", undefined);
    const bytes = new Uint8Array(256 * 1024 + 3);
    const view = bytes.subarray(1, -1);
    for (let i = 0; i < view.length; i++) {
      view[i] = i;
    }

    const block = Array.from({ length: 256 }, (_, i) => String.fromCharCode(i)).join("");
    expect(binary.encode(view)).toBe(block.repeat(1024) + "\0");
    expect(binary.encode(new DataView(bytes.buffer, 255, 3))).toBe("\xfe\xff\0");
  });

  it("handles empty and structural views over shared memory", () => {
    const buffer = new SharedArrayBuffer(5);
    new Uint8Array(buffer).set([1, 0, 128, 255, 2]);
    expect(binary.encode({ buffer, byteOffset: 1, byteLength: 3 })).toBe("\0\x80\xff");
    expect(binary.encode(new DataView(buffer, 5))).toBe("");
  });
});

describe("utf16.decode", () => {
  it.each([false, true])("decodes one or two full chunks with littleEndian=%s", (littleEndian) => {
    const firstChunk = "\ufeff" + "Ā".repeat(8190) + "\ud83d";
    const text = firstChunk + "\ude00" + "に".repeat(8191);
    const view = new DataView(new ArrayBuffer(text.length * 2 + 2), 1, text.length * 2);
    for (let i = 0; i < text.length; i++) {
      view.setUint16(2 * i, text.charCodeAt(i), littleEndian);
    }

    const firstChunkView = new DataView(view.buffer, view.byteOffset, 8192 * 2);
    expect(utf16.decode(firstChunkView, { littleEndian })).toBe(firstChunk);
    expect(utf16.decode(view, { littleEndian })).toBe(text);
  });

  it.each([false, true])("preserves raw code units over multiple chunks with littleEndian=%s", (littleEndian) => {
    vi.stubGlobal("Buffer", undefined);
    const text = "\ufeff" + "x".repeat(8190) + "😀" + "\ud800\0\udfff".repeat(65536) + "\ufffe";
    const bytes = new Uint8Array(text.length * 2 + 2);
    const view = new DataView(bytes.buffer, 1, text.length * 2);
    for (let i = 0; i < text.length; i++) {
      view.setUint16(2 * i, text.charCodeAt(i), littleEndian);
    }
    expect(utf16.decode(view, { littleEndian })).toBe(text);
  });

  it("respects unaligned structural views and shared buffers", () => {
    const buffer = new SharedArrayBuffer(6);
    new Uint8Array(buffer).set([0, 65, 0, 66, 0, 67]);
    expect(utf16.decode(buffer)).toBe("ABC");
    expect(utf16.decode({ buffer, byteOffset: 1, byteLength: 4 }, { littleEndian: true })).toBe("AB");
    expect(utf16.decode(new Uint8Array(buffer, 3, 0))).toBe("");
  });

  it("throws for an odd byte count even if another byte is available outside the view", () => {
    const bytes = new Uint8Array(2 * 8192 + 2);
    expect(() => utf16.decode(bytes.subarray(0, 1))).toThrow(RangeError);
    expect(() => utf16.decode(bytes.subarray(0, -1), { littleEndian: true })).toThrow(RangeError);
  });
});
