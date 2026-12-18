import { describe, expect, it } from "vitest";

import { hex } from "./hex.js";

describe("hex", () => {
  it("encodes and decodes all byte values across large, offset views", () => {
    const bytes = new Uint8Array(256 * 257 + 2);
    const view = new DataView(bytes.buffer, 1, bytes.length - 2);
    for (let i = 0; i < view.byteLength; i++) {
      view.setUint8(i, i);
    }
    const lower = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"))
      .join("")
      .repeat(257);
    expect(hex.encode(view)).toBe(lower);
    expect(hex.encode(view, hex.formats.upper)).toBe(lower.toUpperCase());
    const decoded = hex.decode(lower.toUpperCase(), { separators: "none" });
    expect(decoded.length).toBe(view.byteLength);
    expect(decoded.every((byte, index) => byte === view.getUint8(index))).toBe(true);
  });

  it("resets grouping on each line and preserves partial final groups and lines", () => {
    const repeated = new Uint8Array(5 * 4096 + 3).fill(0xab);
    const format = {
      case: "upper",
      prefix: "0x",
      group: { size: 2, separator: "::" },
      line: { bytesPerLine: 5, separator: "\r\n" },
    } as const;
    const text = "0x" + "ABAB::ABAB::AB\r\n".repeat(4096) + "ABAB::AB";
    expect(hex.format(repeated, format)).toBe(text);
    const parsed = hex.parse(text, { separators: [":", "::", "\r\n"], strict: true });
    expect(parsed.format).toEqual(format);
    expect(parsed.normalized).toBe("ab".repeat(repeated.length));
    expect(parsed.bytes.length).toBe(repeated.length);
    expect(parsed.bytes.every((byte) => byte === 0xab)).toBe(true);
  });

  it("validates custom separators even for compact text and matches the longest separator first", () => {
    expect(() => hex.decode("ab", { separators: [""] })).toThrow("Hex separators must be non-empty strings");
    const options = { separators: ["|", "|fa", "☀"], allowOddLength: true, strict: true };
    const text = "  0XA|faB☀c  ";
    expect(hex.normalize(text, options)).toBe("0abc");
    expect(hex.decode(text, options)).toEqual(new Uint8Array([10, 188]));
    expect(hex.parse(text, options).normalized).toBe("0abc");
    expect(options.separators).toEqual(["|", "|fa", "☀"]);
  });

  it("rejects invalid digits, misplaced separators and disallowed prefixes", () => {
    expect(() => hex.decode("00".repeat(8192) + "0Ł")).toThrow("Input is not valid hexadecimal text");
    expect(() => hex.decode("0x:ab", { strict: true })).toThrow("misplaced separators");
    expect(() => hex.decode("ab::cd", { strict: true })).toThrow("misplaced separators");
    expect(() => hex.decode("ab:", { strict: true })).toThrow("must not end with a separator");
    expect(() => hex.decode("0Xab", { allowPrefix: false })).toThrow("must not include a 0x prefix");
    expect(() => hex.decode("a:bc")).toThrow("even number of characters");
  });

  it("omits inconsistent grouping metadata", () => {
    for (const text of ["aa:bb-cc", "aaaa:bb:cc", "aa:bbbb", "a:b"]) {
      expect(hex.parse(text).format.group).toBeUndefined();
    }
  });

  it("preserves empty output and checks formatting sizes", () => {
    expect(hex.encode(new Uint8Array(), hex.formats.prefixed)).toBe("0x");
    expect(hex.decode(" 0x ", { strict: true })).toEqual(new Uint8Array());
    expect(() => hex.encode(new Uint8Array(), { group: { size: 0, separator: ":" } })).toThrow(RangeError);
    expect(() => hex.encode(new Uint8Array(1), { line: { bytesPerLine: 1.5 } })).toThrow(RangeError);
  });
});
