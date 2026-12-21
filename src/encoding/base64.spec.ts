import { afterEach, describe, expect, it, vi } from "vitest";

import { base64, base64url } from "./index.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("base64", () => {
  it("validates and decodes multi-megabyte payloads without exhausting the regexp stack", () => {
    const prefix = "A".repeat(8 * 1024 * 1024);
    const text = prefix + "//8=";
    expect(base64.is(text)).toBe(true);
    expect(base64.is(prefix + "AA=A")).toBe(false);
    const decoded = base64.decode(text);
    expect(decoded.length).toBe(6 * 1024 * 1024 + 2);
    expect(decoded.at(-1)).toBe(255);

    const url = prefix + "__8=";
    expect(base64url.is(url)).toBe(false);
    expect(base64url.is(url, { allowPadding: true })).toBe(true);
    expect(base64url.decode(url, { allowPadding: true }).at(-1)).toBe(255);
  });

  it("checks length, alphabet and padding after removing supported whitespace", () => {
    for (const text of ["", " \t\r\n", "AA==", "AAA=", "AAAA", "AAAA\n+/\t8 ="]) {
      expect(base64.is(text)).toBe(true);
    }
    for (const text of ["A", "AA", "AAA", "AA=", "A===", "====", "AAAA=", "A=AA", "AA==AAAA", "-_8=", "AAA\f="]) {
      expect(base64.is(text)).toBe(false);
      expect(() => base64.decode(text)).toThrow(new TypeError("Input is not valid Base64 text"));
    }
  });

  it("keeps the distinction between Base64Url alphabet checks and decodable lengths", () => {
    expect(base64url.is("AAAAA")).toBe(true);
    expect(() => base64url.decode("AAAAA")).toThrow(new TypeError("Input is not valid Base64 text"));
  });

  it("accepts unpadded Base64Url when JavaScript callers pass null options", () => {
    // @ts-expect-error JavaScript callers can pass null options
    expect(base64url.is("-_8", null)).toBe(true);
    // @ts-expect-error JavaScript callers can pass null options
    expect(base64url.decode("-_8", null)).toEqual(new Uint8Array([251, 255]));
  });

  it.each([0, 2, 8192])("returns an independent, exact-sized Uint8Array for %i bytes", (length) => {
    for (const codec of [base64, base64url]) {
      const encoded = codec.encode(new Uint8Array(length));
      const decoded = codec.decode(encoded);
      expect(Object.getPrototypeOf(decoded)).toBe(Uint8Array.prototype);
      expect(decoded.byteOffset).toBe(0);
      expect(decoded.byteLength).toBe(length);
      expect(decoded.buffer.byteLength).toBe(length);
      expect(decoded.buffer).not.toBe(codec.decode(encoded).buffer);
    }
  });

  it.each([true, false])("respects byte ranges and whitespace with Buffer available: %s", (useBuffer) => {
    if (!useBuffer) {
      vi.stubGlobal("Buffer", undefined);
    }
    const { buffer } = new Uint8Array([0, 251, 255, 1]);
    expect(base64.encode(new DataView(buffer, 1, 2))).toBe("+/8=");
    expect(base64.encode({ buffer, byteOffset: 1, byteLength: 2 })).toBe("+/8=");
    expect(base64.decode(" +/\r8\t=\n")).toEqual(new Uint8Array([251, 255]));
    expect(base64url.encode(new DataView(buffer, 1, 2))).toBe("-_8");
    expect(base64url.encode({ buffer, byteOffset: 1, byteLength: 2 })).toBe("-_8");
    expect(base64url.decode("-_8")).toEqual(new Uint8Array([251, 255]));
    expect(base64url.decode(" -_\r8\t=\n", { allowPadding: true })).toEqual(new Uint8Array([251, 255]));
  });

  it.each([
    { description: "no isEncoding method", methods: {} },
    { description: "an isEncoding method that rejects Base64Url", methods: { isEncoding: (name: string) => name === "base64" } },
  ])("falls back to standard Base64 when Buffer has $description", ({ methods }) => {
    const toString = vi.fn(() => "+/8=");
    const from = vi.fn((data: unknown) => (typeof data === "string" ? new Uint8Array([251, 255]) : { toString }));
    vi.stubGlobal("Buffer", { from, ...methods });

    expect(base64url.encode(new Uint8Array([251, 255]))).toBe("-_8");
    expect(toString).toHaveBeenCalledWith("base64");
    expect(base64url.decode("-_8")).toEqual(new Uint8Array([251, 255]));
    expect(from).toHaveBeenNthCalledWith(2, "+/8=", "base64");
    expect(base64url.decode("-_8=", { allowPadding: true })).toEqual(new Uint8Array([251, 255]));
    expect(from).toHaveBeenNthCalledWith(3, "+/8=", "base64");
  });
});
