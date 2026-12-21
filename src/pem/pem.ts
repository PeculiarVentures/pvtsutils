import type { BufferSourceLike } from "../bytes/index.js";
import { base64 } from "../encoding/base64.js";
import type { ParsedBytes, Converter } from "../converters/types.js";
import type { PemBlock, PemDecodeOptions, PemEncodeBlock, PemEncodeOptions, PemFormat } from "./types.js";

const LABEL_REGEX = /^[A-Z0-9][A-Z0-9 ._-]*[A-Z0-9]$/i;

interface ParsedPemBody {
  headers?: Record<string, string>;
  lineLength: number;
  base64Text: string;
}

interface MatchedPemBlock extends PemBlock {
  lineLength: number;
  newline: "\n" | "\r\n";
}

function assertLabel(label: string): void {
  if (!LABEL_REGEX.test(label)) {
    throw new TypeError(`Invalid PEM label '${label}'`);
  }
}

function parseBody(body: string): ParsedPemBody {
  const lines: string[] = [];
  const headers: Record<string, string> = {};
  let start = 0;
  while (start < body.length) {
    const end = body.indexOf("\n", start);
    const line = body.slice(start, end < 0 ? body.length : end).trim();
    start = end < 0 ? body.length : end + 1;
    if (!line) {
      continue;
    }
    if (!lines.length) {
      const separator = line.indexOf(":");
      if (separator > 0) {
        headers[line.slice(0, separator).trim()] = line.slice(separator + 1).trim();
        continue;
      }
    }
    lines.push(line);
  }

  return {
    headers: Object.keys(headers).length ? headers : undefined,
    lineLength: lines[0]?.length ?? 64,
    base64Text: lines.join(""),
  };
}

function detectNewline(text: string): "\n" | "\r\n" {
  return /\r\n/.test(text) ? "\r\n" : "\n";
}

function collectBlocks(text: string, options: PemDecodeOptions = {}, firstOnly = false): MatchedPemBlock[] {
  const blocks: MatchedPemBlock[] = [];
  const requestedLabel = options.label;
  let match: RegExpExecArray | null;

  // Index END markers once instead of searching the remaining body for every BEGIN.
  const endings = new Map<string, { offsets: number[]; next: number }>();
  // Look ahead at the closing dashes so markers sharing those dashes are still found.
  const endPattern = /-----END ([^-]+)(?=-----)/g;
  while ((match = endPattern.exec(text))) {
    const rawLabel = match[1];
    let ending = endings.get(rawLabel);
    if (!ending) {
      ending = { offsets: [], next: 0 };
      endings.set(rawLabel, ending);
    }
    ending.offsets.push(match.index);
  }

  const beginPattern = /-----BEGIN ([^-]+)(?=-----)/g;
  while ((match = beginPattern.exec(text))) {
    const rawLabel = match[1];
    const ending = endings.get(rawLabel);
    if (!ending) {
      continue;
    }

    const bodyStart = beginPattern.lastIndex + 5;
    // Each END offset is visited at most once as BEGIN positions advance.
    while (ending.next < ending.offsets.length && ending.offsets[ending.next] < bodyStart) {
      ending.next++;
    }
    const bodyEnd = ending.offsets[ending.next];
    if (bodyEnd === undefined) {
      continue;
    }
    ending.next++;
    const blockEnd = bodyEnd + `-----END ${rawLabel}-----`.length;
    beginPattern.lastIndex = blockEnd;

    const label = rawLabel.trim();
    if (requestedLabel && label !== requestedLabel) {
      continue;
    }

    assertLabel(label);
    const parsed = parseBody(text.slice(bodyStart, bodyEnd));
    // First-block APIs still reject malformed later blocks, but need no decoded bytes from them.
    if (firstOnly && blocks.length) {
      if (!base64.is(parsed.base64Text)) {
        throw new TypeError("Input is not valid Base64 text");
      }
      continue;
    }
    blocks.push({
      label,
      data: base64.decode(parsed.base64Text),
      headers: parsed.headers,
      lineLength: parsed.lineLength,
      newline: detectNewline(text.slice(match.index, blockEnd)),
    });
  }

  if (options.strict && blocks.length === 0) {
    throw new TypeError(requestedLabel ? `No PEM block with label '${requestedLabel}' was found` : "No PEM blocks were found");
  }

  return blocks;
}

/** Encodes buffer data into a PEM block. */
export function encode(label: string, data: BufferSourceLike, options: PemEncodeOptions = {}): string {
  assertLabel(label);
  const lineLength = options.lineLength ?? 64;
  if (!Number.isInteger(lineLength) || lineLength < 1) {
    throw new RangeError("PEM lineLength must be a positive integer");
  }

  const newline = options.newline ?? "\n";
  const lines = [`-----BEGIN ${label}-----`];

  if (options.headers) {
    for (const [name, value] of Object.entries(options.headers)) {
      lines.push(`${name}: ${value}`);
    }
    lines.push("");
  }

  const payload = base64.encode(data);
  for (let i = 0; i < payload.length; i += lineLength) {
    lines.push(payload.slice(i, i + lineLength));
  }
  lines.push(`-----END ${label}-----`);
  return `${lines.join(newline)}${newline}`;
}

/** Encodes multiple PEM blocks into one PEM bundle. */
export function encodeMany(blocks: readonly PemEncodeBlock[], options: PemEncodeOptions = {}): string {
  return blocks.map((block) => encode(block.label, block.data, { ...options, headers: block.headers ?? options.headers })).join("");
}

function toBlock({ label, data, headers }: MatchedPemBlock): PemBlock {
  return { label, data, headers };
}

/** Decodes PEM text into the contained blocks. */
export function decode(text: string, options: PemDecodeOptions = {}): PemBlock[] {
  return collectBlocks(text, options).map(toBlock);
}

/** Finds the first PEM block with the requested label. */
export function find(text: string, label: string): PemBlock | undefined {
  const [block] = collectBlocks(text, { label }, true);
  return block && toBlock(block);
}

/** Finds all PEM blocks with the requested label. */
export function findAll(text: string, label: string): PemBlock[] {
  return decode(text, { label });
}

/** Decodes the first matching PEM block. */
export function decodeFirst(text: string, label?: string): Uint8Array {
  const [block] = collectBlocks(text, { label, strict: true }, true);
  return block.data;
}

/** Parses the first matching PEM block and preserves its formatting metadata. */
export function parse(text: string, options: PemDecodeOptions = {}): ParsedBytes<PemFormat> {
  const [block] = collectBlocks(text, { ...options, strict: true }, true);
  const format: PemFormat = {
    label: block.label,
    headers: block.headers,
    lineLength: block.lineLength,
    newline: block.newline,
  };

  return {
    bytes: block.data,
    format,
    normalized: encode(block.label, block.data, format),
  };
}

/** Formats bytes with preserved PEM metadata. */
export function format(data: BufferSourceLike, value: PemFormat): string {
  return encode(value.label, data, value);
}

/** PEM codec helpers. */
export const pem = { decode, decodeFirst, encode, encodeMany, find, findAll, format, parse } as const;

/** Converter wrapper for PEM text. */
export const pemConverter: Converter<PemEncodeOptions & { label: string }, PemDecodeOptions, PemFormat> = {
  name: "pem",
  encode: (data, options) => {
    if (!options?.label) {
      throw new TypeError("PEM label is required");
    }
    return encode(options.label, data, options);
  },
  decode: (text, options) => decodeFirst(text, options?.label),
  format,
  is: (text): text is string => typeof text === "string" && /-----BEGIN [^-]+-----/.test(text),
  parse,
};
