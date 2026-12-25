import { describe, expect, expectTypeOf, it } from "vitest";

import { base64, bytes, hex, pem, utf8 } from "./index.js";
import type { PemBlock, PemCodec, PemDecodeOptions, PemEncodeBlock, PemEncodeOptions, PemFormat, PemHeaderEntry } from "./index.js";
import type { PemHeaderEntry as PemSubpathHeaderEntry } from "./pem/index.js";

describe("public API", () => {
  it("concatenates and compares buffers", () => {
    const combined = bytes.concat(new Uint8Array([1, 2]), new Uint8Array([3, 4]));

    expect(Array.from(new Uint8Array(combined))).toEqual([1, 2, 3, 4]);
    expect(bytes.equal(new Uint8Array([1, 2]), new Uint8Array([1, 2]))).toBe(true);
    expect(bytes.equal(new Uint8Array([1, 2]), new Uint8Array([1, 3]))).toBe(false);
  });

  it("round-trips the common encodings", () => {
    const payload = utf8.encode("hi");

    expect(hex.encode(payload)).toBe("6869");
    expect(base64.encode(payload)).toBe("aGk=");
    expect(utf8.decode(base64.decode("aGk="))).toBe("hi");
  });

  it("exports ordered PEM header types from the root and PEM entries", () => {
    type OptionalEntries = readonly PemHeaderEntry[] | undefined;
    type FindOptions = Pick<PemDecodeOptions, "includeHeaderEntries"> | undefined;

    expectTypeOf<PemHeaderEntry>().toEqualTypeOf<readonly [name: string, value: string]>();
    expectTypeOf<PemSubpathHeaderEntry>().toEqualTypeOf<PemHeaderEntry>();
    expectTypeOf<PemBlock["headerEntries"]>().toEqualTypeOf<OptionalEntries>();
    expectTypeOf<PemEncodeBlock["headerEntries"]>().toEqualTypeOf<OptionalEntries>();
    expectTypeOf<PemEncodeOptions["headerEntries"]>().toEqualTypeOf<OptionalEntries>();
    expectTypeOf<PemFormat["headerEntries"]>().toEqualTypeOf<OptionalEntries>();
    expectTypeOf<PemDecodeOptions["includeHeaderEntries"]>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<Parameters<PemCodec["find"]>[2]>().toEqualTypeOf<FindOptions>();
    expectTypeOf<Parameters<PemCodec["findAll"]>[2]>().toEqualTypeOf<FindOptions>();
    expectTypeOf(pem).toMatchTypeOf<PemCodec>();
  });
});
