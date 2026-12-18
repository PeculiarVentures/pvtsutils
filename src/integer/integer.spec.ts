import { describe, expect, it } from "vitest";

import { int, uint } from "./index.js";

const list = (data: Uint8Array) => Array.from(data);

describe("uint", () => {
  it("encodes big-endian bytes with the fewest digits", () => {
    expect(list(uint.encode(0))).toEqual([0]);
    expect(list(uint.encode(0x7f))).toEqual([0x7f]);
    expect(list(uint.encode(0x80))).toEqual([0x80]);
    expect(list(uint.encode(0x010203))).toEqual([1, 2, 3]);
    expect(list(uint.encode(Number.MAX_SAFE_INTEGER))).toEqual([0x1f, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
  });

  it("encodes base-128 digits", () => {
    // OID arc 113549 -> 86 F7 0D once continuation bits are added
    expect(list(uint.encode(113549, { bitsPerByte: 7 }))).toEqual([0x06, 0x77, 0x0d]);
    expect(uint.decode(new Uint8Array([0x06, 0x77, 0x0d]), { bitsPerByte: 7 })).toBe(113549);
  });

  it.each([1, 2, 3, 4, 5, 6, 7, 8])("round-trips %i-bit digits", (bits) => {
    const radix = 2 ** bits;
    const options = { bitsPerByte: bits };

    for (const value of [0, 1, radix - 1, radix, radix + 1, radix ** 2 - 1, radix ** 2, 1000]) {
      const encoded = uint.encode(value, options);

      expect(encoded.every((digit) => digit < radix)).toBe(true);
      expect(uint.decode(encoded, options)).toBe(value);
      expect(uint.decodeBigInt(uint.encode(BigInt(value), options), options)).toBe(BigInt(value));
    }

    expect(list(uint.encode(radix - 1, options))).toEqual([radix - 1]);
    expect(list(uint.encode(radix, options))).toEqual([1, 0]);
    expect(list(uint.encode(radix, { ...options, length: 4 }))).toEqual([0, 0, 1, 0]);
    expect(() => uint.encode(radix ** 2, { ...options, length: 2 })).toThrow(RangeError);

    if (bits < 8) {
      expect(() => uint.decode(new Uint8Array([radix]), options)).toThrow(RangeError);
      expect(() => uint.decodeBigInt(new Uint8Array([radix]), options)).toThrow(RangeError);
    }
  });

  it("left-pads to a fixed length and rejects values that do not fit", () => {
    expect(list(uint.encode(0x41, { length: 4 }))).toEqual([0, 0, 0, 0x41]);
    expect(() => uint.encode(0, { length: 0 })).toThrow(RangeError);
    expect(() => uint.encode(0x0100, { length: 1 })).toThrow(RangeError);
    expect(() => uint.encode(1, { length: -1 })).toThrow(RangeError);
  });

  it("round-trips values beyond 2^53 as bigint", () => {
    const value = 2n ** 64n + 1n;
    const encoded = uint.encode(value);

    expect(list(encoded)).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 1]);
    expect(uint.decodeBigInt(encoded)).toBe(value);
    expect(() => uint.decode(encoded)).toThrow(RangeError);
  });

  describe.each([1, 2, 3, 4, 5, 6, 7, 8])("bigint with %i-bit digits", (bitsPerByte) => {
    const options = { bitsPerByte };

    // Group a binary string independently of the codec's hexadecimal chunks.
    function checkDigits(binary: string) {
      const value = BigInt(`0b${binary}`);
      const size = Math.ceil(binary.length / bitsPerByte);
      const padded = binary.padStart(size * bitsPerByte, "0");
      const expected = new Uint8Array(size);
      for (let i = 0; i < size; i++) {
        expected[i] = Number.parseInt(padded.slice(i * bitsPerByte, (i + 1) * bitsPerByte), 2);
      }
      expect(uint.encode(value, options)).toEqual(expected);
      expect(uint.decodeBigInt(expected, options)).toBe(value);
    }

    it("matches exact digits across chunk, safe integer and digit boundaries", () => {
      for (const width of [bitsPerByte, 24, 48, 53, 72, 11 * bitsPerByte]) {
        checkDigits("1".repeat(width));
        checkDigits("1" + "0".repeat(width));
        checkDigits("1" + "0".repeat(width - 1) + "1");
      }
    });

    it("matches a large mixed-bit fixture with internal zeros", () => {
      checkDigits("1011000111100101".repeat(256) + "0".repeat(100) + "1001101");
    });

    it("preserves zero and explicit length semantics", () => {
      expect(list(uint.encode(0n, options))).toEqual([0]);
      expect(() => uint.encode(0n, { ...options, length: 0 })).toThrow(RangeError);
      expect(uint.decodeBigInt(new Uint8Array(), options)).toBe(0n);
      expect(uint.decodeBigInt(new Uint8Array(100), options)).toBe(0n);

      const value = 1n << BigInt(64 * bitsPerByte);
      const padded = new Uint8Array(70);
      padded[5] = 1;
      expect(uint.encode(value, { ...options, length: padded.length })).toEqual(padded);
      expect(uint.decodeBigInt(padded, options)).toBe(value);
      expect(() => uint.encode(value, { ...options, length: 64 })).toThrow(RangeError);
    });

    if (bitsPerByte < 8) {
      it("rejects an out-of-range digit late in a large input", () => {
        const bytes = new Uint8Array(100).fill(1);
        bytes[99] = 1 << bitsPerByte;
        expect(() => uint.decodeBigInt(bytes, options)).toThrow(RangeError);
      });
    }
  });

  it("decodes numbers up to the safe integer limit", () => {
    expect(uint.decode(new Uint8Array())).toBe(0);
    expect(uint.decode(new Uint8Array([0x01, 0x00]))).toBe(256);
    expect(uint.decode(uint.encode(Number.MAX_SAFE_INTEGER))).toBe(Number.MAX_SAFE_INTEGER);
    expect(() => uint.decode(uint.encode(BigInt(Number.MAX_SAFE_INTEGER) + 1n))).toThrow(RangeError);
    expect(uint.decodeBigInt(new ArrayBuffer(0))).toBe(0n);
  });

  it("rejects invalid input", () => {
    expect(() => uint.encode(-1)).toThrow(RangeError);
    expect(() => uint.encode(-1n)).toThrow(RangeError);
    expect(() => uint.encode(1.5)).toThrow(RangeError);
    expect(() => uint.encode(2 ** 53)).toThrow(RangeError);
    expect(() => uint.encode(1, { bitsPerByte: 0 })).toThrow(RangeError);
    expect(() => uint.encode(1, { bitsPerByte: 9 })).toThrow(RangeError);
    expect(() => uint.decode(new Uint8Array([0x80]), { bitsPerByte: 7 })).toThrow(RangeError);
    expect(() => uint.decodeBigInt(new Uint8Array([0x80]), { bitsPerByte: 7 })).toThrow(RangeError);
  });
});

describe("int", () => {
  it("encodes minimal two's complement", () => {
    expect(list(int.encode(0))).toEqual([0x00]);
    expect(list(int.encode(127))).toEqual([0x7f]);
    expect(list(int.encode(128))).toEqual([0x00, 0x80]);
    expect(list(int.encode(256))).toEqual([0x01, 0x00]);
    expect(list(int.encode(-1))).toEqual([0xff]);
    expect(list(int.encode(-128))).toEqual([0x80]);
    expect(list(int.encode(-129))).toEqual([0xff, 0x7f]);
    expect(list(int.encode(-(2n ** 63n)))).toEqual([0x80, 0, 0, 0, 0, 0, 0, 0]);
  });

  it.each([1, 2, 3, 7, 8, 9, 32, 4096])("encodes both sides of the %i-byte signed range", (length) => {
    const limit = 1n << BigInt(length * 8 - 1);
    const max = new Uint8Array(length).fill(0xff);
    max[0] = 0x7f;
    const min = new Uint8Array(length);
    min[0] = 0x80;

    expect(int.encode(limit - 1n)).toEqual(max);
    expect(int.encode(-limit)).toEqual(min);
    expect(int.encode(limit)).toEqual(Uint8Array.of(0x00, ...min));
    expect(int.encode(-limit - 1n)).toEqual(Uint8Array.of(0xff, ...max));
    expect(() => int.encode(limit, { length })).toThrow(RangeError);
    expect(() => int.encode(-limit - 1n, { length })).toThrow(RangeError);
  });

  it("encodes large mixed-byte values with minimal and extended signs", () => {
    const bytes = new Uint8Array(4096);
    for (let i = 0; i < bytes.length; i += 4) {
      bytes.set([0x81, 0x00, 0xff, 0x42], i);
    }
    const positive = BigInt("0x" + "8100ff42".repeat(1024));
    const negative = positive - (1n << BigInt(bytes.length * 8));
    expect(int.encode(positive)).toEqual(Uint8Array.of(0x00, ...bytes));
    expect(int.encode(negative)).toEqual(bytes);
    expect(int.encode(positive, { length: bytes.length + 2 })).toEqual(Uint8Array.of(0x00, 0x00, ...bytes));
    expect(int.encode(negative, { length: bytes.length + 2 })).toEqual(Uint8Array.of(0xff, 0xff, ...bytes));
  });

  it("sign-extends to a fixed length", () => {
    expect(list(int.encode(1, { length: 3 }))).toEqual([0, 0, 1]);
    expect(list(int.encode(-2, { length: 3 }))).toEqual([0xff, 0xff, 0xfe]);
    expect(() => int.encode(128, { length: 1 })).toThrow(RangeError);
    expect(() => int.encode(1, { length: 0 })).toThrow(RangeError);
  });

  it("decodes two's complement", () => {
    expect(int.decode(new Uint8Array([0x00]))).toBe(0);
    expect(int.decode(new Uint8Array([0x00, 0x80]))).toBe(128);
    expect(int.decode(new Uint8Array([0xff, 0x7f]))).toBe(-129);
    expect(int.decode(new Uint8Array([0xff, 0xff]))).toBe(-1);
    expect(int.decodeBigInt(new Uint8Array([0x80, 0, 0, 0, 0, 0, 0, 0]))).toBe(-(2n ** 63n));
    expect(() => int.decode(new Uint8Array([0x80, 0, 0, 0, 0, 0, 0, 0]))).toThrow(RangeError);
    expect(() => int.decode(new Uint8Array())).toThrow(RangeError);
  });

  it("round-trips across byte boundaries", () => {
    for (const value of [0, 1, -1, 127, 128, -128, -129, 255, 256, 32767, 32768, -32768, -32769, Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER]) {
      expect(int.decode(int.encode(value))).toBe(value);
    }
    expect(() => int.encode(2 ** 53)).toThrow(RangeError);
  });

  it("detects needlessly long encodings", () => {
    expect(int.isMinimal(new Uint8Array())).toBe(false);
    expect(int.isMinimal(new Uint8Array([0x00]))).toBe(true);
    expect(int.isMinimal(new Uint8Array([0x00, 0x80]))).toBe(true);
    expect(int.isMinimal(new Uint8Array([0xff, 0x7f]))).toBe(true);
    expect(int.isMinimal(new Uint8Array([0x00, 0x7f]))).toBe(false);
    expect(int.isMinimal(new Uint8Array([0xff, 0x80]))).toBe(false);
  });
});
