<h1 align="center">
  @peculiar/utils
</h1>

<div align="center">

![NPM License](https://img.shields.io/npm/l/@peculiar/utils)
![GitHub Actions Workflow Status](https://img.shields.io/github/actions/workflow/status/PeculiarVentures/pvtsutils/publish.yml?branch=master&label=publish)
[![npm version](https://img.shields.io/npm/v/@peculiar/utils.svg)](https://www.npmjs.com/package/@peculiar/utils)
![Coveralls](https://img.shields.io/coverallsCoverage/github/PeculiarVentures/pvtsutils)
[![npm downloads](https://img.shields.io/npm/dm/@peculiar/utils.svg)](https://www.npmjs.com/package/@peculiar/utils)

</div>

Modern byte, text, converter registry, and PEM utilities for TypeScript projects.

The package is designed around a modular v2 API:

- multi-entry exports for tree-shake-friendly imports;
- `encode` and `decode` terminology;
- an extensible runtime converter registry;
- generic PEM helpers without PKI-specific parsing;
- a legacy compatibility layer for historical `pvtsutils` consumers.

## Install

```bash
npm install @peculiar/utils
```

## Breaking Changes In v4

v4 ships ESM only. The CommonJS build (`*.cjs` files and `require` export conditions) has been removed.

- **Node.js `^20.19.0 || >=22.12.0` is required** (previously `>=16`). These versions support `require()` of ES modules, so CommonJS code can keep using `require("@peculiar/utils")` without changes.
- **TypeScript projects that compile to CommonJS** need `"module": "node20"` or `"nodenext"` (TypeScript 5.9+). With `"module": "node16"` the compiler reports TS1479.
- **ESM and bundler setups** (`"module": "preserve"`, `"moduleResolution": "bundler"`) work without changes.
- **Legacy `"moduleResolution": "node"` (node10)** resolves only the root entry through `types`. Subpath imports such as `@peculiar/utils/encoding` need one of the settings above.

The public API is unchanged; only packaging and runtime requirements changed.

## Entry Points

```ts
import { bytes } from "@peculiar/utils";
import { hex, base64, base64url } from "@peculiar/utils/encoding";
import { int, uint } from "@peculiar/utils/integer";
import { pem } from "@peculiar/utils/pem";
import { convert, createConverterRegistry, defaultConverters } from "@peculiar/utils/converters";
import { Convert } from "@peculiar/utils/legacy";
```

## Bytes Helpers

`@peculiar/utils/bytes` stays focused on stateless byte sequence utilities. It does not include stateful readers, writers, ASN.1 parsing, PDF parsing, or other structured binary readers. For structured binary parsing, use a dedicated binary reader package.

```ts
import { bytes } from "@peculiar/utils";

const offset = bytes.indexOf(new Uint8Array([0x25, 0x25, 0x45, 0x4f, 0x46]), "%%EOF", {
  encoding: "ascii",
});

const suffix = bytes.endsWith(new Uint8Array([0x25, 0x25, 0x45, 0x4f, 0x46]), "%%EOF", {
  encoding: "ascii",
});
```

### Find `startxref` In A PDF Tail

```ts
import { lastIndexOf } from "@peculiar/utils/bytes";

const tailStart = Math.max(0, pdf.byteLength - 4096);

const offset = lastIndexOf(pdf, "startxref", {
  encoding: "ascii",
  start: pdf.byteLength,
  end: tailStart,
});

if (offset === -1) {
  throw new Error("PDF startxref marker not found");
}
```

### Find `startxref` Via `tail`

```ts
import { lastIndexOf, tail } from "@peculiar/utils/bytes";

const pdfTail = tail(pdf, 4096);

const localOffset = lastIndexOf(pdfTail, "startxref", {
  encoding: "ascii",
});

const offset = localOffset === -1 ? -1 : pdf.byteLength - pdfTail.byteLength + localOffset;
```

### Check Prefixes And Suffixes

```ts
import { bytes } from "@peculiar/utils";

bytes.startsWith(data, "-----BEGIN", { encoding: "ascii" });
bytes.endsWith(data, "%%EOF", { encoding: "ascii" });
```

### Compare Byte Sequences

```ts
import { bytes } from "@peculiar/utils";

const result = bytes.compare(a, b);

if (result === 0) {
  console.log("equal");
}
```

## Convert API

The default `convert` facade is a convenience singleton backed by the built-in registry.

```ts
import { convert } from "@peculiar/utils/converters";

const bytes = convert.decode("base64", "AQID");
const text = convert.encode("hex", bytes, { case: "upper" });
```

Deprecated `convert.to(...)` and `convert.from(...)` aliases are still available for temporary migration, but the primary v2 API is `encode` and `decode`.

## Transcode

Direct text-to-text transcoding goes through the registry without a manual intermediate step.

```ts
import { convert } from "@peculiar/utils/converters";
import { hex } from "@peculiar/utils/encoding";

const pemText = convert.transcode("AQID", {
  from: "base64",
  to: "pem",
  toOptions: {
    label: "CERTIFICATE",
  },
});

const hexText = convert.transcode(pemText, {
  from: "pem",
  fromOptions: { label: "CERTIFICATE" },
  to: "hex",
  toOptions: hex.formats.colonUpper,
});
```

There is intentionally no chain API.

## Integer Codecs

`@peculiar/utils/integer` converts integers to and from big-endian bytes. Both codecs accept `number` or `bigint`; `decode` returns a `number` and throws a `RangeError` outside the safe integer range, while `decodeBigInt` has no limit.

```ts
import { int, uint } from "@peculiar/utils/integer";

uint.encode(0x010203); // Uint8Array [1, 2, 3]
uint.encode(0x41, { length: 4 }); // Uint8Array [0, 0, 0, 65]
uint.encode(113549, { bitsPerByte: 7 }); // base-128 digits: Uint8Array [6, 119, 13]
uint.decode(new Uint8Array([6, 119, 13]), { bitsPerByte: 7 }); // 113549
uint.decodeBigInt(new Uint8Array([1, 0, 0, 0, 0, 0, 0, 0, 1])); // 18446744073709551617n

int.encode(128); // two's complement: Uint8Array [0, 128]
int.encode(-129); // Uint8Array [255, 127]
int.encode(-2, { length: 3 }); // sign-extended: Uint8Array [255, 255, 254]
int.decode(new Uint8Array([255, 127])); // -129
int.isMinimal(new Uint8Array([0, 127])); // false: redundant leading 0x00
```

`bitsPerByte: 7` produces the raw base-128 digits only. Set the continuation bits yourself when you need an ASN.1 OID arc or tag number.

## Hex Formatting

The `hex` codec accepts common input styles and can format output explicitly.

```ts
import { hex } from "@peculiar/utils/encoding";

hex.decode("0102030405060708090a0b0c");
hex.decode("01020304 05060708 090a0b0c");
hex.decode("01:02:03:04:05:06:07:08:09:0A:0B:0C");
hex.decode("0x0102030405060708090a0b0c");

hex.encode(new Uint8Array([1, 2, 3, 4]), hex.formats.colonUpper);
hex.encode(new Uint8Array([1, 2, 3, 4]), {
  prefix: "0x",
  group: {
    size: 2,
    separator: " ",
  },
});
```

Available presets:

- `hex.formats.compact`
- `hex.formats.upper`
- `hex.formats.colon`
- `hex.formats.colonUpper`
- `hex.formats.groupsOf4`
- `hex.formats.prefixed`

## Preserve Formatting

Use `parse` and `format` when you want to keep the original visual style of a hex string.

```ts
import { hex } from "@peculiar/utils/encoding";

const parsed = hex.parse("01:02:03:04:05:06");

parsed.bytes;
parsed.format;
parsed.normalized;

const updated = hex.format(new Uint8Array([0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff]), parsed.format);
```

The same capabilities are available through the registry facade:

```ts
import { convert } from "@peculiar/utils/converters";

const parsed = convert.parse("hex", "01:02:03:04");
const formatted = convert.format("hex", new Uint8Array([0xaa, 0xbb, 0xcc, 0xdd]), parsed.format);
```

## PEM Helpers

PEM support stays generic. The package does not parse ASN.1, validate PKI semantics, or handle encrypted PEM containers.

```ts
import { pem } from "@peculiar/utils/pem";

const text = pem.encode("CERTIFICATE", new Uint8Array([1, 2, 3]));
const blocks = pem.decode(text);
const block = pem.find(text, "CERTIFICATE");
const matches = pem.findAll(text, "CERTIFICATE");

const bundle = pem.encodeMany([
  { label: "CERTIFICATE", data: new Uint8Array([1, 2, 3]) },
  { label: "PRIVATE KEY", data: new Uint8Array([4, 5, 6]) },
]);
```

### Labels and mixed bundles

Labels start and end with an ASCII letter or digit and can be a single character. They can also contain spaces, periods, underscores, and hyphens. Five consecutive hyphens mark a boundary, so runs of up to four are allowed inside a label. Decoding pairs the exact raw `BEGIN` and `END` labels, then trims the label before returning or filtering it. Both comparisons are case-sensitive. `pemConverter.is` and `convert.detect` recognize PEM from a valid opening boundary alone.

Every selected block must contain a Base64 payload. The decoder now recognizes `PRIVACY-ENHANCED MESSAGE` blocks, so a `MIC-CLEAR` message containing plain text can cause `pem.decode()` and `pem.decodeFirst()` to throw an invalid Base64 error. To read certificates from a mixed bundle, use `pem.findAll(bundle, "CERTIFICATE")` or `pem.decodeFirst(bundle, "CERTIFICATE")` to skip unrelated payloads.

Label filters select **top-level blocks**. The decoder pairs each recognized `BEGIN` with the next matching `END` before applying the filter. A `CERTIFICATE` beside a `FOO-BAR` block is visible to the filter. A `CERTIFICATE` between its markers is hidden, just as it would be inside `OUTER`. Version 4.1.2 could find the nested certificate because it ignored hyphenated labels. An incomplete `BEGIN FOO-BAR` can also pair with the end of a later `FOO-BAR` block and hide intervening blocks.

### Legacy headers

Before the payload, a `Name: value` line starts a new legacy header even when indented. Lines beginning with a space or tab immediately after a header continue its value if another header follows or a blank line separates them from the payload. The decoder trims each continuation and joins it to the value with a single space.

If there is no following header or blank separator, the first indented line containing only Base64 characters, padding, and whitespace starts the payload. A later invalid line then raises a Base64 error. If the first indented line itself contains an invalid character, the decoder can still interpret it as a continuation when payload follows. A blank line at the end of the block alone does not count as a separator.

**When upgrading from 4.1.2**, put a blank line between the last header and the first payload line. In the following example, the blank line inside the indented data changes which bytes the decoder returns.

```text
Name: v
  AQID

  BAUG
```

Version 4.1.2 decoded all six bytes. The decoder now reads `Name` as `v AQID` and decodes only `BAUG` to `[4, 5, 6]`. To keep all six bytes, insert a blank line immediately after `Name: v`.

When writing headers from a map or ordered entries, the encoder throws a `TypeError` if a header line contains its block's exact closing boundary, such as `-----END DATA-----` in a `DATA` block. `pem.parse()` throws the same error if a normalized header contains the closing boundary after unfolding headers or trimming spaces from the raw label. Use `pem.decode()` to read the headers and bytes from the original block.

For the legacy `headers` map, the encoder checks for the closing boundary. Before encoding untrusted maps, reject line feeds (`\n`) in names and values, blank names, and names containing colons.

### Ordered headers

By default, decoded blocks and `pem.parse()` format metadata expose headers through `headers`, where the last value for each name wins. Pass `{ includeHeaderEntries: true }` to `pem.decode()` or `pem.parse()`, or as the third argument to `pem.find()` or `pem.findAll()`, to also get `headerEntries`. The array preserves source order and repeated names, including numeric-looking names. A headerless block yields `[]` when requested. Both modes apply the same label matching and payload validation rules and decode the same payload bytes.

```ts
import { pem, type PemHeaderEntry } from "@peculiar/utils/pem";

const headerEntries: readonly PemHeaderEntry[] = [
  ["Key", "first"],
  ["Key", "second"],
];
const text = pem.encode("DATA", new Uint8Array([1, 2, 3]), { headerEntries });
const [block] = pem.decode(text, { includeHeaderEntries: true });
block.headers; // { Key: "second" }
block.headerEntries; // [["Key", "first"], ["Key", "second"]]

const bundle = pem.encodeMany([block]);
const parsed = pem.parse(bundle, { includeHeaderEntries: true });
const normalized = pem.format(parsed.bytes, parsed.format);
const updated = pem.format(parsed.bytes, {
  ...parsed.format,
  headerEntries: [["Key", "replacement"]],
});
```

`pem.encode()` and `pem.format()` give `headerEntries` precedence over `headers`. For `pem.encodeMany()`, precedence is block entries, block map, global entries, then global map. An explicit `headerEntries: []` omits the header section. Use nonblank, colon-free names and unfolded values. The encoder rejects line feeds (`\n`) in either field. Round-tripping preserves header names, unfolded values, order, and repetitions with normalized whitespace.

## Safe Decode And Detection

```ts
import { convert } from "@peculiar/utils/converters";

const result = convert.tryDecode("hex", "01:02:03");

if (result.ok) {
  console.log(result.bytes);
} else {
  console.error(result.error);
}

const candidates = convert.detect("-----BEGIN DATA-----\nAQID\n-----END DATA-----\n", {
  formats: ["pem", "base64", "hex"],
});
```

## Custom Registries

Applications can create isolated registries instead of mutating global state.

```ts
import { createConverterRegistry, defaultConverters } from "@peculiar/utils/converters";

const registry = createConverterRegistry(defaultConverters);

registry.register({
  name: "base58btc",
  aliases: ["b58"],
  encode(data) {
    return base58btcEncode(data);
  },
  decode(text) {
    return base58btcDecode(text);
  },
});
```

Name and alias conflicts throw by default. Use `{ override: true }` only when replacement is intentional.

## Typed Converter Options

Built-in converters expose typed options through the registry facade.

```ts
import { convert } from "@peculiar/utils/converters";

convert.encode("hex", new Uint8Array([1, 2, 3]), {
  case: "upper",
});
```

Wrong options are rejected by TypeScript:

```ts
convert.encode("hex", new Uint8Array([1, 2, 3]), {
  label: "CERTIFICATE",
});
```

Custom converters can extend the options map via module augmentation:

```ts
declare module "@peculiar/utils/converters" {
  interface ConverterOptionsMap {
    base58btc: {
      encode: Base58EncodeOptions;
      decode: Base58DecodeOptions;
    };
  }
}
```

## Legacy Compatibility

The old `pvtsutils`-style surface is preserved under the legacy entry point.

```ts
import { BufferSourceConverter, Convert, assign, combine, isEqual } from "@peculiar/utils/legacy";
```

Unlike the lenient `utf8` codec, the legacy UTF-8 helpers (`ToUtf8String`, `FromUtf8String`, and `ToString`/`FromString` with `"utf8"`) are strict, as in `pvtsutils` 1.x: malformed bytes and lone surrogates throw instead of being replaced with U+FFFD, and a leading BOM is preserved. The error is a `TypeError` (`pvtsutils` threw `URIError`).

## Migrating From `pvutils`

`pvutils` is superseded by this package. It has no compatibility layer; use the replacements below.

| `pvutils`                                        | Replacement                                                                        |
| ------------------------------------------------ | ---------------------------------------------------------------------------------- |
| `utilToBase(value, base, reserved)`              | `uint.encode(value, { bitsPerByte: base, length: reserved })`                      |
| `utilFromBase(data, base)`                       | `uint.decode(data, { bitsPerByte: base })` or `uint.decodeBigInt(...)`             |
| `utilEncodeTC(value)`                            | `int.encode(value)`                                                                |
| `utilDecodeTC.call(block)`                       | `int.decode(block.valueHex)`; `int.isMinimal(...)` for the "Needlessly long" check |
| `isEqualBuffer(a, b)`                            | `bytes.equal(a, b)`                                                                |
| `utilConcatBuf(...)` / `utilConcatView(...)`     | `bytes.concat(...)` / `bytes.concatToUint8Array([...])`                            |
| `bufferToHexCodes(data)`                         | `hex.encode(data, { case: "upper" })`                                              |
| `toBase64(arrayBufferToString(data), url, ...)`  | `base64.encode(data)` / `base64url.encode(data)`                                   |
| `stringToArrayBuffer(fromBase64(text, url))`     | `base64.decode(text)` / `base64url.decode(text)`                                   |
| `arrayBufferToString` / `stringToArrayBuffer`    | `binary.encode` / `binary.decode`                                                  |
| `padNumber(value, length)`                       | `String(value).padStart(length, "0")`                                              |
| `getParametersValue(params, name, defaultValue)` | `params[name] ?? defaultValue`                                                     |
| `clearProps(object, names)`                      | `delete object[name]`                                                              |

Behavior differences:

- The integer codecs throw a `RangeError` for values they cannot represent. `pvutils` returned an empty buffer, and it lost precision above 2^53 (above 2^47 for negative two's complement values).
- `base64.decode` and `base64url.decode` reject invalid text. `pvutils` decoded garbage silently and added zero bytes to unpadded input, so code that trimmed its output (for example to a power-of-two length) no longer needs to.
- `base64url.decode` rejects `=` padding by default, which `pvutils` accepted. Pass `{ allowPadding: true }` to accept correctly padded input such as JWK values produced by tools that pad.
- `padNumber` returned `""` when the number had more digits than `length` (`padNumber(123, 2) === ""`), while `padStart` returns the full text (`"123"`). Check the length explicitly if you relied on that width check.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the development setup, required checks, and release process.
