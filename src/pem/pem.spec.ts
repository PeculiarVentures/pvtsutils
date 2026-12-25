import { describe, expect, it, vi } from "vitest";

import { convert } from "../converters/index.js";
import { decode, decodeFirst, encode, encodeMany, find, findAll, format, parse, pemConverter } from "./index.js";

describe("pem", () => {
  it.each(["FOO-BAR", "PRIVACY-ENHANCED MESSAGE", "A", "7", "a----b.c_d"])('round-trips the label "%s" across the PEM APIs', (label) => {
    const data = Uint8Array.of(1, 2, 3);
    const text = encode(label, data);
    const block = { label, data, headers: undefined };

    expect(decode(text)).toEqual([block]);
    expect(find(text, label)).toEqual(block);
    expect(findAll(text, label)).toEqual([block]);
    expect(pemConverter.is?.(text)).toBe(true);
    expect(convert.detect(text, { formats: ["pem"] })).toEqual([{ format: "pem", confidence: 1 }]);
  });

  it("matches and filters hyphenated labels by their existing case and whitespace rules", () => {
    const padded = "-----BEGIN  Foo-Bar -----AQID-----END  Foo-Bar -----";
    const other = "-----BEGIN FOO-BAR-----BAUG-----END FOO-BAR-----";
    const unmatched = "-----BEGIN Foo-Bar-----?-----END foo-bar-----";
    const bundle = unmatched + padded + other;

    expect(decode(bundle)).toEqual([
      { label: "Foo-Bar", data: Uint8Array.of(1, 2, 3) },
      { label: "FOO-BAR", data: Uint8Array.of(4, 5, 6) },
    ]);
    expect(find(bundle, "Foo-Bar")).toEqual({ label: "Foo-Bar", data: Uint8Array.of(1, 2, 3) });
    expect(findAll(bundle, "FOO-BAR")).toEqual([{ label: "FOO-BAR", data: Uint8Array.of(4, 5, 6) }]);
    expect(findAll(bundle, "foo-bar")).toEqual([]);
    expect(decode("-----BEGIN  Foo-Bar -----AQID-----END Foo-Bar-----")).toEqual([]);
    expect(() => encode("A-----B", Uint8Array.of(1))).toThrow("Invalid PEM label 'A-----B'");
  });

  it("skips malformed opening markers during detection", () => {
    expect(pemConverter.is?.(null)).toBe(false);
    expect(pemConverter.is?.("-----BEGIN BAD?-----")).toBe(false);
    const text = "-----BEGIN BAD?-----BEGIN FOO-BAR-----";
    expect(pemConverter.is?.(text)).toBe(true);
    expect(convert.detect(text, { formats: ["pem"] })).toEqual([{ format: "pem", confidence: 1 }]);
  });

  it("wraps more lines than can be passed as function arguments", () => {
    const data = new Uint8Array(3 * 65_536);
    const text = encode("DATA", data, { lineLength: 1, newline: "\r\n" });
    expect(text).toBe(`-----BEGIN DATA-----\r\n${"A\r\n".repeat(4 * 65_536)}-----END DATA-----\r\n`);
  });

  it("preserves the first payload line length across blank lines and headers", () => {
    const text = "-----BEGIN DATA-----\r\n Name: value \r\n\n Other: two:parts \n\t\n  AQID \r\n \n BAUG\n-----END DATA-----";
    const parsed = parse(text);
    expect(parsed.bytes).toEqual(Uint8Array.of(1, 2, 3, 4, 5, 6));
    expect(parsed.format).toEqual({ label: "DATA", headers: { Name: "value", Other: "two:parts" }, lineLength: 4, newline: "\r\n" });
  });

  it.each(["\n", "\r\n"] as const)("unfolds indented header values before another header and a payload separator (%j)", (newline) => {
    const text = ["-----BEGIN FOO-BAR-----", " Name: first ", "\tSECOND ", "  third, fourth ", " Other: ", "\tfifth", "  sixth, seventh", "", "  AQID ", "\tBAUG", "-----END FOO-BAR-----", ""].join(
      newline,
    );
    const data = Uint8Array.of(1, 2, 3, 4, 5, 6);
    const headers = { Name: "first SECOND third, fourth", Other: "fifth sixth, seventh" };

    expect(decode(text)).toEqual([{ label: "FOO-BAR", data, headers }]);
    expect(parse(text)).toEqual({
      bytes: data,
      format: { label: "FOO-BAR", headers, lineLength: 4, newline },
      normalized: encode("FOO-BAR", data, { headers, lineLength: 4, newline }),
    });
  });

  it("distinguishes folded values from indented payload without a separator", () => {
    const text = "-----BEGIN A-----\n Name: first \n  part two, part three \n\t AQID \n  BAUG \n\n-----END A-----";
    const data = Uint8Array.of(1, 2, 3, 4, 5, 6);

    expect(decode(text)).toEqual([{ label: "A", data, headers: { Name: "first part two, part three" } }]);
    expect(decode("-----BEGIN A-----\n Name: first\n  AQID\n  BAUG\n\n-----END A-----")).toEqual([{ label: "A", data, headers: { Name: "first" } }]);
    expect(decode("-----BEGIN A-----\r\n  AQID\r\n\tBAUG\r\n-----END A-----")).toEqual([{ label: "A", data, headers: undefined }]);
  });

  it("uses the blank separator to disambiguate a Base64-looking final continuation", () => {
    const prefix = "-----BEGIN A-----\nName: first\n  QUJD\n";
    const suffix = "SGk=\n-----END A-----";

    expect(decode(prefix + "\n" + suffix)).toEqual([{ label: "A", data: Uint8Array.of(72, 105), headers: { Name: "first QUJD" } }]);
    expect(decode(prefix + suffix)).toEqual([{ label: "A", data: Uint8Array.of(65, 66, 67, 72, 105), headers: { Name: "first" } }]);
  });

  it("keeps all indented payload bytes across blank lines after a header separator", () => {
    const header = "-----BEGIN DATA-----\nName: v\n";
    const payload = "  AQID\n\n  BAUG\n-----END DATA-----";
    expect(decode(header + payload)).toEqual([{ label: "DATA", headers: { Name: "v AQID" }, data: Uint8Array.of(4, 5, 6) }]);
    expect(decode(header + "\n" + payload)).toEqual([{ label: "DATA", headers: { Name: "v" }, data: Uint8Array.of(1, 2, 3, 4, 5, 6) }]);
  });

  it("keeps invalid payload errors after headers", () => {
    expect(() => decode("-----BEGIN A-----\nName: first\n\n  ???\n-----END A-----")).toThrow("Input is not valid Base64 text");
    expect(() => decode("-----BEGIN A-----\nName: first\n  ???\n\n-----END A-----")).toThrow("Input is not valid Base64 text");
  });

  it.each(["\n", "\r\n"] as const)("rejects malformed lines after indented payload starts (%j)", (newline) => {
    const prefix = ["-----BEGIN A-----", "Name: v"];
    const end = "-----END A-----";
    const invalidMiddle = [...prefix, "  AQID", "  BA?G", "  BwgJ", end].join(newline);
    const invalidLast = [...prefix, "  a real fold, with punctuation", "  AQID", "  BA?G", end].join(newline);

    expect(() => decode(invalidMiddle)).toThrow("Input is not valid Base64 text");
    expect(() => decode(invalidLast)).toThrow("Input is not valid Base64 text");
  });

  it("validates later matching blocks even when returning only the first", () => {
    const first = encode("DATA", Uint8Array.of(1));
    const bundle = first + encode("DATA", Uint8Array.of(2));
    expect(find(bundle, "DATA")).toEqual({ label: "DATA", data: Uint8Array.of(1) });
    expect(decodeFirst(bundle)).toEqual(Uint8Array.of(1));
    expect(parse(bundle).normalized).toBe(first);
    expect(findAll(bundle, "DATA")).toHaveLength(2);

    const invalid = bundle + "-----BEGIN DATA-----?-----END DATA-----";
    expect(() => find(invalid, "DATA")).toThrow("Input is not valid Base64 text");
    expect(() => decodeFirst(invalid)).toThrow("Input is not valid Base64 text");
    expect(() => parse(invalid)).toThrow("Input is not valid Base64 text");
    expect(decodeFirst(first + "-----BEGIN OTHER-----?-----END OTHER-----", "DATA")).toEqual(Uint8Array.of(1));
  });

  it("decodes adjacent single-line blocks surrounded by unrelated text", () => {
    const text = "before -----BEGIN DATA-----AQID-----END DATA----------BEGIN OTHER-----BAUG-----END OTHER----- after";

    expect(decode(text)).toEqual([
      { label: "DATA", data: new Uint8Array([1, 2, 3]) },
      { label: "OTHER", data: new Uint8Array([4, 5, 6]) },
    ]);
    expect(parse(text).format).toEqual({ label: "DATA", headers: undefined, lineLength: 4, newline: "\n" });
    expect(pemConverter.parse?.(text, { label: "OTHER" }).bytes).toEqual(new Uint8Array([4, 5, 6]));
  });

  it("matches raw labels exactly before trimming or filtering them", () => {
    expect(decode("-----BEGIN  data -----AQID-----END  data -----", { label: "data" })).toEqual([{ label: "data", data: new Uint8Array([1, 2, 3]) }]);
    expect(decode("-----BEGIN DATA-----AQID-----END data-----")).toEqual([]);
    expect(decode("-----BEGIN  DATA -----AQID-----END DATA-----")).toEqual([]);
    expect(decode("-----BEGIN BAD?-----AQID-----END BAD?-----", { label: "DATA" })).toEqual([]);
  });

  it("skips unmatched markers and recovers subsequent complete blocks", () => {
    const first = encode("DATA", new Uint8Array([1]));
    const second = encode("DATA", new Uint8Array([2]));
    const text = `-----END DATA-----\n-----BEGIN MISSING-----\n${first}-----END DATA-----\n${second}-----BEGIN DATA-----`;

    expect(decode(text)).toEqual([
      { label: "DATA", data: new Uint8Array([1]) },
      { label: "DATA", data: new Uint8Array([2]) },
    ]);
    expect(decode("-----BEGIN DATA-----AQID-----END OTHER-----")).toEqual([]);
    expect(decode("-----BEGIN -----\n-----BEGIN DATA\n-----BEGIN DATA-----AQID-----END DATA-----")).toEqual([{ label: "DATA", data: new Uint8Array([1, 2, 3]) }]);
  });

  it("skips unsupported hyphenated labels before, after, and around supported blocks", () => {
    const foreignLabel = "X.509-CERT (v3)";
    const begin = `-----BEGIN ${foreignLabel}-----\n`;
    const end = `-----END ${foreignLabel}-----\n`;
    const foreign = `${begin}foreign payload\n${end}`;
    const data = Uint8Array.of(1, 2, 3);
    const certificate = encode("CERTIFICATE", data);
    const block = { label: "CERTIFICATE", data, headers: undefined };

    for (const bundle of [foreign + certificate, certificate + foreign, begin + certificate + end]) {
      expect(decode(bundle)).toEqual([block]);
      expect(decodeFirst(bundle)).toEqual(data);
      expect(find(bundle, "CERTIFICATE")).toEqual(block);
    }

    expect(decode(foreign)).toEqual([]);
    expect(() => decode(foreign, { strict: true })).toThrow("No PEM blocks were found");
    expect(() => decode(foreign, { label: foreignLabel, strict: true })).toThrow(`No PEM block with label '${foreignLabel}' was found`);
  });

  it("rejects invalid Base64 payload in a supported hyphenated block", () => {
    const text = "-----BEGIN PRIVACY-ENHANCED MESSAGE-----\nProc-Type: 4,MIC-CLEAR\n\nHello world!\n-----END PRIVACY-ENHANCED MESSAGE-----";
    const certificate = encode("CERTIFICATE", Uint8Array.of(1));

    expect(() => decode(text)).toThrow("Input is not valid Base64 text");
    expect(() => decodeFirst(certificate + text)).toThrow("Input is not valid Base64 text");
    expect(decodeFirst(certificate + text, "CERTIFICATE")).toEqual(Uint8Array.of(1));
  });

  it("preserves matching behavior for nested and overlapping boundaries", () => {
    const nested = "-----BEGIN OUTER-----\n-----BEGIN DATA-----AQID-----END DATA-----\n-----END OUTER-----";

    expect(() => decode(nested)).toThrow("Input is not valid Base64 text");
    expect(decode(nested, { label: "DATA" })).toEqual([]);
    expect(decode("-----BEGIN MISSING-----BEGIN DATA-----AQID-----END DATA-----")).toEqual([{ label: "DATA", data: new Uint8Array([1, 2, 3]) }]);
    expect(() => decode("-----BEGIN DATA-----AQID-----END OTHER-----END DATA-----")).toThrow("Input is not valid Base64 text");
    expect(decode("-----BEGIN DATA-----AQID-----END DATA-----ignored-----END DATA-----")).toEqual([{ label: "DATA", data: new Uint8Array([1, 2, 3]) }]);
  });

  it.each(["FOO-BAR", "PRIVACY-ENHANCED MESSAGE", "OUTER"])("filters nested and adjacent CERTIFICATE blocks consistently with %s", (label) => {
    const data = Uint8Array.of(1, 2, 3);
    const certificate = encode("CERTIFICATE", data);
    const opening = `-----BEGIN ${label}-----\n`;
    const nested = `${opening}${certificate}-----END ${label}-----`;
    const outer = encode(label, data);
    const withMarkerInHeader = encode(label, data, { headers: { Note: "-----BEGIN CERTIFICATE-----AQID-----END CERTIFICATE-----" } });

    expect(find(nested, "CERTIFICATE")).toBeUndefined();
    expect(findAll(nested, "CERTIFICATE")).toEqual([]);
    expect(() => decodeFirst(nested, "CERTIFICATE")).toThrow("No PEM block with label 'CERTIFICATE' was found");
    expect(findAll(opening + certificate + outer, "CERTIFICATE")).toEqual([]);
    expect(findAll(withMarkerInHeader, "CERTIFICATE")).toEqual([]);
    expect(findAll(outer + certificate, "CERTIFICATE")).toEqual([{ label: "CERTIFICATE", data }]);
  });

  it("preserves empty-body decoding and CRLF formatting metadata", () => {
    expect(decode("-----BEGIN DATA----------END DATA-----")).toEqual([{ label: "DATA", data: new Uint8Array() }]);
    const text = "-----BEGIN DATA-----\r\nProc-Type: 4,ENCRYPTED\r\n\r\nAQID\r\nBAUG\r\n-----END DATA-----\r\n";
    const parsed = parse(text);

    expect(parsed.bytes).toEqual(new Uint8Array([1, 2, 3, 4, 5, 6]));
    expect(parsed.format).toEqual({ label: "DATA", headers: { "Proc-Type": "4,ENCRYPTED" }, lineLength: 4, newline: "\r\n" });
    expect(parsed.normalized).toBe(text);
  });

  it("preserves missing-block behavior across all decoding APIs", () => {
    const text = "-----BEGIN DATA-----\n".repeat(10);

    expect(decode(text)).toEqual([]);
    expect(find(text, "DATA")).toBeUndefined();
    expect(findAll(text, "DATA")).toEqual([]);
    expect(() => decode(text, { strict: true })).toThrow("No PEM blocks were found");
    expect(() => decodeFirst(text)).toThrow("No PEM blocks were found");
    expect(() => decodeFirst(text, "DATA")).toThrow("No PEM block with label 'DATA' was found");
    expect(() => parse(text)).toThrow("No PEM blocks were found");
    expect(() => pemConverter.decode(text)).toThrow("No PEM blocks were found");
    expect(() => pemConverter.parse?.(text)).toThrow("No PEM blocks were found");
  });

  it.each([
    ["repeated BEGIN markers", () => "-----BEGIN CERTIFICATE-----\n".repeat(50_000)],
    ["unmatched hyphenated markers", () => "-----BEGIN TEST-LABEL-----\n-----END OTHER-LABEL-----\n".repeat(50_000)],
    ["distinct BEGIN labels", () => Array.from({ length: 50_000 }, (_, index) => `-----BEGIN LABEL${index}-----\n`).join("")],
    ["mismatched END markers", () => "-----BEGIN DATA-----\n-----END OTHER-----\n".repeat(50_000)],
  ])("processes %s without excessive scanning", (_name, createText) => {
    const text = createText();
    const start = Date.now();

    expect(decode(text)).toEqual([]);
    // A generous budget for linear scanning; the old parser takes seconds on these inputs.
    expect(Date.now() - start).toBeLessThan(1_000);
  });

  it("advances past large runs of obsolete END markers", () => {
    const text = `${"-----END DATA-----\n".repeat(50_000)}${encode("DATA", new Uint8Array([1]))}`;

    expect(decode(text)).toEqual([{ label: "DATA", data: new Uint8Array([1]) }]);
  });

  it("encodes and decodes PEM blocks with headers", () => {
    const data = new Uint8Array([104, 105]);

    const text = encode("DATA", data, {
      headers: {
        "Proc-Type": "4,ENCRYPTED",
      },
      lineLength: 4,
      newline: "\r\n",
    });

    expect(text).toBe("-----BEGIN DATA-----\r\nProc-Type: 4,ENCRYPTED\r\n\r\naGk=\r\n-----END DATA-----\r\n");
    expect(decode(text)).toEqual([
      {
        label: "DATA",
        data: data,
        headers: {
          "Proc-Type": "4,ENCRYPTED",
        },
      },
    ]);
    expect(Array.from(decodeFirst(text))).toEqual([104, 105]);
    expect(Array.from(pemConverter.decode(text, { label: "DATA" }))).toEqual([104, 105]);

    const parsed = parse(text);
    expect(parsed.format).toEqual({
      label: "DATA",
      headers: {
        "Proc-Type": "4,ENCRYPTED",
      },
      lineLength: 4,
      newline: "\r\n",
    });
    expect(format(new Uint8Array([170, 187]), parsed.format)).toBe("-----BEGIN DATA-----\r\nProc-Type: 4,ENCRYPTED\r\n\r\nqrs=\r\n-----END DATA-----\r\n");
  });

  it("preserves ordered and repeated headers after unfolding", () => {
    const newline = "\r\n";
    const text = ["-----BEGIN DATA-----", "10: ten:parts", " Key: ", "\tFIRST ", " first, second ", "2: two", "Key: LAST", "\tFINAL", "", "AQID", "BAUG", "-----END DATA-----", ""].join(newline);
    const data = Uint8Array.of(1, 2, 3, 4, 5, 6);
    const headers = { 10: "ten:parts", Key: "LAST FINAL", 2: "two" };
    const headerEntries = [
      ["10", "ten:parts"],
      ["Key", "FIRST first, second"],
      ["2", "two"],
      ["Key", "LAST FINAL"],
    ] as const;
    const block = { label: "DATA", data, headers };
    const withEntries = { ...block, headerEntries };
    const options = { includeHeaderEntries: true };

    expect(decode(text)).toStrictEqual([block]);
    expect(decode(text, { includeHeaderEntries: false })).toStrictEqual([block]);
    expect(decode(text, options)).toStrictEqual([withEntries]);

    const other = encode("data", data);
    const bundle = other + text + encode("DATA", data);
    const plain = { label: "DATA", data, headers: undefined };
    expect(find(bundle, "DATA")).toStrictEqual(block);
    expect(find(bundle, "DATA", options)).toStrictEqual(withEntries);
    expect(findAll(bundle, "DATA")).toStrictEqual([block, plain]);
    expect(findAll(bundle, "DATA", options)).toStrictEqual([withEntries, { ...plain, headerEntries: [] }]);
    expect(decodeFirst(bundle, "DATA")).toStrictEqual(data);
    expect(pemConverter.decode(bundle, { ...options, label: "DATA" })).toStrictEqual(data);

    const legacyFormat = { label: "DATA", headers, lineLength: 4, newline };
    expect(parse(text).format).toStrictEqual(legacyFormat);
    expect(parse(text, { includeHeaderEntries: false }).format).toStrictEqual(legacyFormat);

    const normalized = ["-----BEGIN DATA-----", "10: ten:parts", "Key: FIRST first, second", "2: two", "Key: LAST FINAL", "", "AQID", "BAUG", "-----END DATA-----", ""].join(newline);
    const parsed = parse(bundle, { ...options, label: "DATA" });
    expect(parsed).toStrictEqual({ bytes: data, format: { ...legacyFormat, headerEntries }, normalized });
    expect(format(parsed.bytes, parsed.format)).toBe(normalized);
    expect(encodeMany([decode(text, options)[0]], { lineLength: 4, newline })).toBe(normalized);
  });

  it("reports an empty array for a headerless block only when requested", () => {
    const data = new Uint8Array();
    const text = encode("DATA", data);
    const block = { label: "DATA", data, headers: undefined };
    const options = { includeHeaderEntries: true };
    const legacyFormat = { label: "DATA", headers: undefined, lineLength: 64, newline: "\n" };

    expect(decode(text)).toStrictEqual([block]);
    expect(decode(text, options)).toStrictEqual([{ ...block, headerEntries: [] }]);
    expect(parse(text)).toStrictEqual({ bytes: data, format: legacyFormat, normalized: text });
    expect(parse(text, options)).toStrictEqual({ bytes: data, format: { ...legacyFormat, headerEntries: [] }, normalized: text });
  });

  it("keeps prototype-related names in order while preserving the legacy map", () => {
    const text = "-----BEGIN DATA-----\n__proto__: first\n  folded, value\nconstructor: ctor\ntoString: string\n__proto__: second\n\nAQID\n-----END DATA-----\n";
    const data = Uint8Array.of(1, 2, 3);
    const headers = { constructor: "ctor", toString: "string" };
    const headerEntries = [
      ["__proto__", "first folded, value"],
      ["constructor", "ctor"],
      ["toString", "string"],
      ["__proto__", "second"],
    ];
    const options = { includeHeaderEntries: true };

    expect(decode(text)).toStrictEqual([{ label: "DATA", data, headers }]);
    const [block] = decode(text, options);
    expect(block).toStrictEqual({ label: "DATA", data, headers, headerEntries });
    expect(Object.getPrototypeOf(block.headers)).toBe(Object.prototype);
    expect(decode(encodeMany([block]), options)).toStrictEqual([block]);

    const protoOnly = encode("DATA", data, { headerEntries: [["__proto__", "value"]] });
    expect(decode(protoOnly)).toStrictEqual([{ label: "DATA", data, headers: undefined }]);
    expect(decode(protoOnly, options)).toStrictEqual([{ label: "DATA", data, headers: undefined, headerEntries: [["__proto__", "value"]] }]);
  });

  it("uses ordered entries over a header map when encoding or formatting", () => {
    const data = Uint8Array.of(1, 2, 3);
    const headers = { Key: "map" };
    const headerEntries = [
      ["Key", "first"],
      ["Key", "second"],
    ] as const;
    const text = "-----BEGIN DATA-----\nKey: first\nKey: second\n\nAQID\n-----END DATA-----\n";
    const headerless = encode("DATA", data);

    expect(encode("DATA", data, { headers, headerEntries })).toBe(text);
    expect(format(data, { label: "DATA", headers, headerEntries })).toBe(text);
    expect(encode("DATA", data, { headers, headerEntries: [] })).toBe(headerless);
    expect(format(data, { label: "DATA", headers, headerEntries: [] })).toBe(headerless);
  });

  it("uses block entries, block maps, global entries, then global maps in a bundle", () => {
    const data = Uint8Array.of(1, 2, 3);
    const block = { label: "DATA", data };
    const headers = { Key: "global map" };
    const headerEntries = [["Key", "global entry"]] as const;
    const blockHeaders = { Key: "block map" };
    const blockEntries = [["Key", "block entry"]] as const;

    expect(
      encodeMany(
        [
          { ...block, headers: blockHeaders, headerEntries: blockEntries },
          { ...block, headers: blockHeaders },
          block,
          { ...block, headers: blockHeaders, headerEntries: [] },
          { ...block, headers: {} },
        ],
        { headers, headerEntries },
      ),
    ).toBe(
      [
        encode("DATA", data, { headerEntries: blockEntries }),
        encode("DATA", data, { headers: blockHeaders }),
        encode("DATA", data, { headerEntries }),
        encode("DATA", data),
        encode("DATA", data, { headers: {} }),
      ].join(""),
    );
    expect(encodeMany([block], { headers })).toBe(encode("DATA", data, { headers }));
    expect(encodeMany([block], { headers, headerEntries: [] })).toBe(encode("DATA", data));
  });

  describe("header syntax", () => {
    const label = "DATA";
    const data = Uint8Array.of(1, 2, 3);
    const lineFeedError = new TypeError("PEM header names and values cannot contain line feeds");
    const nameError = new TypeError("PEM header names must be nonempty and cannot contain colons");

    it.each([
      ["LF in the name", "Key\nName", "value", lineFeedError],
      ["CRLF in the value", "Key", "first\r\nsecond", lineFeedError],
      ["an empty name", "", "value", nameError],
      ["a whitespace-only name", " \t", "value", nameError],
      ["a colon in the name", "First:Second", "value", nameError],
    ])("rejects %s in maps and ordered entries", (_description, name, value, error) => {
      expect(() => encode(label, data, { headers: { [name]: value } })).toThrow(error);
      expect(() => encode(label, data, { headerEntries: [[name, value]] })).toThrow(error);
    });

    it("validates the selected headers in bundles and formatted output", () => {
      const block = { label, data };
      const headers = { Key: "first\nsecond" };
      const headerless = encode(label, data);

      expect(() => encodeMany([block], { headers })).toThrow(lineFeedError);
      expect(() => encodeMany([{ ...block, headers }], { headerEntries: [["Key", "valid"]] })).toThrow(lineFeedError);
      expect(() => format(data, { label, headers })).toThrow(lineFeedError);
      expect(encode(label, data, { headers, headerEntries: [] })).toBe(headerless);
      expect(encodeMany([{ ...block, headerEntries: [] }], { headers })).toBe(headerless);
      expect(format(data, { label, headers, headerEntries: [] })).toBe(headerless);
    });

    it("preserves standalone carriage returns, colons in values, and the empty map separator", () => {
      const text = "-----BEGIN DATA-----\nKey\rName: first:\rsecond\n\nAQID\n-----END DATA-----\n";
      const parsed = parse(text, { includeHeaderEntries: true });
      expect(parsed.format.headerEntries).toStrictEqual([["Key\rName", "first:\rsecond"]]);
      expect(parsed.normalized).toBe(text);
      expect(parse(text).normalized).toBe(text);
      expect(encode(label, data, { headers: {} })).toBe("-----BEGIN DATA-----\n\nAQID\n-----END DATA-----\n");
    });

    it("validates the emitted text after coercing JavaScript map values once", () => {
      const count = 42 as unknown as string;
      const toString = vi.fn(() => "first:second");
      const object = { toString } as unknown as string;
      const multiline = { toString: () => "first\nsecond" } as unknown as string;

      expect(encode(label, data, { headers: { Count: count, Object: object } })).toBe("-----BEGIN DATA-----\nCount: 42\nObject: first:second\n\nAQID\n-----END DATA-----\n");
      expect(toString).toHaveBeenCalledTimes(1);
      expect(() => encode(label, data, { headers: { Multiline: multiline } })).toThrow(lineFeedError);
    });

    it("requires string names and values in ordered entries", () => {
      const count = 42 as unknown as string;
      const error = new TypeError("PEM header names and values must be strings");

      expect(() => encode(label, data, { headerEntries: [[count, "value"]] })).toThrow(error);
      expect(() => encode(label, data, { headerEntries: [["Count", count]] })).toThrow(error);
    });
  });

  describe("closing boundaries in header lines", () => {
    const label = "DATA";
    const data = Uint8Array.of(1, 2, 3);
    const closingBoundary = "-----END DATA-----";
    const boundaryError = new TypeError("PEM header contains the block's closing boundary");
    const headers = { Key: `before ${closingBoundary} after` };
    const headerEntries = [["Key", headers.Key]] as const;

    it.each([
      ["map name", { headers: { [`Before ${closingBoundary} After`]: "value" } }],
      ["map value", { headers }],
      ["entry name", { headerEntries: [[`Before ${closingBoundary} After`, "value"]] }],
      ["entry value", { headerEntries }],
    ] as const)("rejects the block's closing boundary in a %s", (_description, options) => {
      expect(() => encode(label, data, options)).toThrow(boundaryError);
    });

    it("rejects the block's closing boundary in bundles and formatted output", () => {
      expect(() => encodeMany([{ label, data, headerEntries }])).toThrow(boundaryError);
      expect(() => format(data, { label, headers })).toThrow(boundaryError);
    });

    it("checks only the selected headers", () => {
      expect(encode(label, data, { headers, headerEntries: [] })).toBe(encode(label, data));
      const replacements = [["Key", "replacement"]] as const;
      expect(format(data, { label, headers, headerEntries: replacements })).toBe(encode(label, data, { headerEntries: replacements }));
      expect(encodeMany([{ label, data, headers: { Key: "override" } }], { headerEntries })).toBe(encode(label, data, { headers: { Key: "override" } }));
    });

    it("allows other labels, different case, and incomplete boundaries", () => {
      const entries = [
        ["Other", "-----END OTHER-----"],
        ["Case", "-----END data-----"],
        ["Incomplete", "-----END DATA----"],
      ] as const;
      const headers = Object.fromEntries(entries);
      const text = encode(label, data, { headerEntries: entries });

      expect(encode(label, data, { headers })).toBe(text);
      expect(decode(text, { includeHeaderEntries: true })).toStrictEqual([{ label, data, headers, headerEntries: entries }]);
    });

    it("decodes folded text whose normalized header would contain the closing boundary", () => {
      const text = "-----BEGIN DATA-----\nK: a, -----END\n DATA-----\n\nAQID\n-----END DATA-----\n";
      const options = { includeHeaderEntries: true };
      const value = `a, ${closingBoundary}`;
      const block = { label, data, headers: { K: value } };

      expect(decode(text)).toStrictEqual([block]);
      expect(decode(text, options)).toStrictEqual([{ ...block, headerEntries: [["K", value]] }]);
      expect(decodeFirst(text)).toStrictEqual(data);
      expect(() => parse(text)).toThrow(boundaryError);
      expect(() => parse(text, options)).toThrow(boundaryError);
    });

    it("decodes padded labels whose normalized header would contain the closing boundary", () => {
      const value = `x ${closingBoundary} y`;
      const text = `-----BEGIN DATA -----\nK: ${value}\n\nAQID\n-----END DATA -----\n`;
      const options = { includeHeaderEntries: true };
      const block = { label, data, headers: { K: value } };

      expect(decode(text)).toStrictEqual([block]);
      expect(decode(text, options)).toStrictEqual([{ ...block, headerEntries: [["K", value]] }]);
      expect(() => parse(text)).toThrow(boundaryError);
      expect(() => parse(text, options)).toThrow(boundaryError);
    });
  });

  it.each([false, true])("keeps filtering and malformed-block errors with includeHeaderEntries set to %s", (includeHeaderEntries) => {
    const options = { includeHeaderEntries };
    const data = Uint8Array.of(1, 2, 3);
    const first = "-----BEGIN DATA-----\nKey: first\n  folded, value\n  AQID\n-----END DATA-----\n";
    const later = "-----BEGIN DATA-----\nKey: second\n  ???\n-----END DATA-----\n";
    const unrelated = "-----BEGIN OTHER-----?-----END OTHER-----";
    const error = "Input is not valid Base64 text";

    expect(decode(first + unrelated, { ...options, label: "DATA", strict: true })[0].data).toStrictEqual(data);
    expect(parse(first + unrelated, { ...options, label: "DATA" }).bytes).toStrictEqual(data);
    expect(() => decode(first, { ...options, label: "MISSING", strict: true })).toThrow("No PEM block with label 'MISSING' was found");
    expect(find(first, "MISSING", options)).toBeUndefined();
    expect(findAll(first, "MISSING", options)).toStrictEqual([]);
    expect(() => decode(first + later, options)).toThrow(error);
    expect(() => find(first + later, "DATA", options)).toThrow(error);
    expect(() => findAll(first + later, "DATA", options)).toThrow(error);
    expect(() => parse(first + later, options)).toThrow(error);
    expect(() => decodeFirst(first + later, "DATA")).toThrow(error);
  });

  it("filters labels and rejects invalid PEM input", () => {
    const first = encode("FIRST", new Uint8Array([1]));
    const second = encode("SECOND", new Uint8Array([2]));
    const text = `${first}${second}`;

    expect(decode(text, { label: "SECOND" })).toEqual([
      {
        label: "SECOND",
        data: new Uint8Array([2]),
      },
    ]);
    expect(decode(text, { label: "MISSING" })).toEqual([]);
    expect(() => decode(text, { label: "MISSING", strict: true })).toThrow("No PEM block with label 'MISSING' was found");
    expect(() => decode("not pem", { strict: true })).toThrow("No PEM blocks were found");
    expect(() => encode("bad label!", new Uint8Array([1]))).toThrow(TypeError);
    expect(() => encode("DATA", new Uint8Array([1]), { lineLength: 0 })).toThrow(RangeError);
    expect(() => decode("-----BEGIN BAD?-----\naGk=\n-----END BAD?-----\n")).toThrow("Invalid PEM label 'BAD?'");
    expect(find(text, "SECOND")).toEqual({
      label: "SECOND",
      data: new Uint8Array([2]),
    });
    expect(find(text, "MISSING")).toBeUndefined();
    expect(findAll(text, "FIRST")).toEqual([{ label: "FIRST", data: new Uint8Array([1]) }]);
    expect(
      encodeMany([
        { label: "FIRST", data: new Uint8Array([1]) },
        { label: "SECOND", data: new Uint8Array([2]) },
      ]),
    ).toBe(text);
    expect(pemConverter.is?.("-----BEGIN DATA-----\naGk=\n-----END DATA-----\n")).toBe(true);
    expect(pemConverter.is?.("plain text")).toBe(false);
    expect(pemConverter.encode(new Uint8Array([1]), { label: "ALT" })).toContain("-----BEGIN ALT-----");
    expect(() => pemConverter.encode(new Uint8Array([1]), {} as never)).toThrow("PEM label is required");
  });
});
