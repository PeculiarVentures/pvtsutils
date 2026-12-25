import type { BufferSourceLike } from "../bytes/index.js";
import { base64 } from "../encoding/base64.js";
import type { ParsedBytes, Converter } from "../converters/types.js";
import type { PemBlock, PemDecodeOptions, PemEncodeBlock, PemEncodeOptions, PemFormat, PemHeaderEntry } from "./types.js";

const BOUNDARY = "-----";
const BEGIN_PREFIX = `${BOUNDARY}BEGIN `;
const END_PREFIX = `${BOUNDARY}END `;
const LABEL_REGEX = /^[A-Z0-9](?:[A-Z0-9 ._-]*[A-Z0-9])?$/i;
const NON_BASE64_CHARACTER = /[^A-Za-z0-9+/=\r\t ]/;

interface ParsedPemBody {
  headers?: Record<string, string>;
  headerEntries?: PemHeaderEntry[];
  lineLength: number;
  base64Text: string;
}

interface MatchedPemBlock extends PemBlock {
  lineLength: number;
  newline: "\n" | "\r\n";
}

function isLabel(label: string): boolean {
  return LABEL_REGEX.test(label) && !label.includes(BOUNDARY);
}

function invalidLabelError(label: string): TypeError {
  return new TypeError(`Invalid PEM label '${label}'`);
}

// Stop at the first delimiter and leave its dashes available to overlapping markers.
// A new prefix always starts with that delimiter, so searches never rescan a label.
function boundaryPattern(marker: "BEGIN" | "END"): RegExp {
  return marker === "BEGIN" ? /-----BEGIN (?!-----)(.+?)(?=-----)/gs : /-----END (?!-----)(.+?)(?=-----)/gs;
}

/** Checks for a valid PEM opening marker without decoding the body. */
export function hasPemBegin(text: unknown): text is string {
  if (typeof text !== "string") {
    return false;
  }
  const pattern = boundaryPattern("BEGIN");
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    if (isLabel(match[1].trim())) {
      return true;
    }
  }
  return false;
}

function finishHeader(
  headers: Record<string, string> | undefined,
  headerEntries: PemHeaderEntry[] | undefined,
  name: string,
  value: string,
  lines: string[],
  count: number,
): Record<string, string> | undefined {
  if (count) {
    const continuation = lines.splice(0, count).join(" ");
    value = value ? `${value} ${continuation}` : continuation;
  }
  // The legacy map has never stored this name as an own property.
  if (name !== "__proto__") {
    headers ??= {};
    headers[name] = value;
  }
  headerEntries?.push([name, value]);
  return headers;
}

function parseBody(body: string, includeHeaderEntries = false): ParsedPemBody {
  // Keep ambiguous indented lines in the payload buffer until their role is known.
  const lines: string[] = [];
  const headerEntries: PemHeaderEntry[] | undefined = includeHeaderEntries ? [] : undefined;
  let headers: Record<string, string> | undefined;
  let headerName: string | undefined;
  let headerValue = "";
  let separated = false;
  let folded = 0;
  let start = 0;
  while (start < body.length) {
    const lineStart = start;
    const end = body.indexOf("\n", start);
    const line = body.slice(start, end < 0 ? body.length : end).trim();
    start = end < 0 ? body.length : end + 1;
    if (!line) {
      separated = true;
      continue;
    }
    if (lines.length && headerName === undefined) {
      lines.push(line);
      continue;
    }

    const separator = line.indexOf(":");
    if (separator > 0) {
      if (headerName !== undefined) {
        headers = finishHeader(headers, headerEntries, headerName, headerValue, lines, lines.length);
      }
      headerName = line.slice(0, separator).trim();
      headerValue = line.slice(separator + 1).trim();
      separated = false;
      folded = 0;
      continue;
    }
    if (headerName !== undefined) {
      if (!separated && (body[lineStart] === " " || body[lineStart] === "\t")) {
        lines.push(line);
        // An implicit fold ends at the first Base64-looking line.
        if (folded === lines.length - 1 && NON_BASE64_CHARACTER.test(line)) {
          folded = lines.length;
        }
        continue;
      }
      headers = finishHeader(headers, headerEntries, headerName, headerValue, lines, separated ? lines.length : folded);
      headerName = undefined;
    }
    lines.push(line);
  }
  // A trailing blank alone doesn't separate headers from a payload. Keep all
  // lines for Base64 validation if no payload starts after the potential fold.
  if (headerName !== undefined) {
    headers = finishHeader(headers, headerEntries, headerName, headerValue, lines, folded < lines.length ? folded : 0);
  }

  return {
    headers,
    headerEntries,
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
  const endPattern = boundaryPattern("END");
  while ((match = endPattern.exec(text))) {
    const rawLabel = match[1];
    let ending = endings.get(rawLabel);
    if (!ending) {
      ending = { offsets: [], next: 0 };
      endings.set(rawLabel, ending);
    }
    ending.offsets.push(match.index);
  }

  const beginPattern = boundaryPattern("BEGIN");
  while ((match = beginPattern.exec(text))) {
    const rawLabel = match[1];
    const ending = endings.get(rawLabel);
    if (!ending) {
      continue;
    }

    const bodyStart = beginPattern.lastIndex + BOUNDARY.length;
    // Each END offset is visited at most once as BEGIN positions advance.
    while (ending.next < ending.offsets.length && ending.offsets[ending.next] < bodyStart) {
      ending.next++;
    }
    const bodyEnd = ending.offsets[ending.next];
    if (bodyEnd === undefined) {
      continue;
    }

    const label = rawLabel.trim();
    const validLabel = isLabel(label);
    // Unsupported hyphenated markers were previously ignored. Leave any nested blocks visible.
    if (!validLabel && rawLabel.includes("-")) {
      continue;
    }

    ending.next++;
    const blockEnd = bodyEnd + END_PREFIX.length + rawLabel.length + BOUNDARY.length;
    beginPattern.lastIndex = blockEnd;

    if (requestedLabel && label !== requestedLabel) {
      continue;
    }
    if (!validLabel) {
      throw invalidLabelError(label);
    }
    const validateOnly = firstOnly && blocks.length > 0;
    const parsed = parseBody(text.slice(bodyStart, bodyEnd), !validateOnly && options.includeHeaderEntries);
    // First-block APIs still reject malformed later blocks, but need no decoded bytes from them.
    if (validateOnly) {
      if (!base64.is(parsed.base64Text)) {
        throw new TypeError("Input is not valid Base64 text");
      }
      continue;
    }
    blocks.push({
      label,
      data: base64.decode(parsed.base64Text),
      headers: parsed.headers,
      headerEntries: parsed.headerEntries,
      lineLength: parsed.lineLength,
      newline: detectNewline(text.slice(match.index, blockEnd)),
    });
  }

  if (options.strict && blocks.length === 0) {
    throw new TypeError(requestedLabel ? `No PEM block with label '${requestedLabel}' was found` : "No PEM blocks were found");
  }

  return blocks;
}

function encodeHeaderLine(name: string, value: string, closingBoundary: string): string {
  if (typeof name !== "string" || typeof value !== "string") {
    throw new TypeError("PEM header names and values must be strings");
  }
  if (name.includes("\n") || value.includes("\n")) {
    throw new TypeError("PEM header names and values cannot contain line feeds");
  }
  if (!name.trim() || name.includes(":")) {
    throw new TypeError("PEM header names must be nonempty and cannot contain colons");
  }
  const line = `${name}: ${value}`;
  if (line.includes(closingBoundary)) {
    throw new TypeError("PEM header contains the block's closing boundary");
  }
  return line;
}

/**
 * Encodes buffer data into a PEM block. Ordered entries take precedence over the header map.
 * @throws {@link TypeError} If a header has a blank name, a colon in its name, a line feed, or the block's closing boundary.
 */
export function encode(label: string, data: BufferSourceLike, options: PemEncodeOptions = {}): string {
  if (!isLabel(label)) {
    throw invalidLabelError(label);
  }
  const lineLength = options.lineLength ?? 64;
  if (!Number.isInteger(lineLength) || lineLength < 1) {
    throw new RangeError("PEM lineLength must be a positive integer");
  }

  const newline = options.newline ?? "\n";
  const lines = [`${BEGIN_PREFIX}${label}${BOUNDARY}`];
  const closingBoundary = `${END_PREFIX}${label}${BOUNDARY}`;

  const headerEntries = options.headerEntries;
  const headers = headerEntries ? undefined : options.headers;
  if (headerEntries) {
    for (const [name, value] of headerEntries) {
      lines.push(encodeHeaderLine(name, value, closingBoundary));
    }
    if (headerEntries.length) {
      lines.push("");
    }
  } else if (headers) {
    for (const name of Object.keys(headers)) {
      // Convert legacy JavaScript values to strings once before validation.
      lines.push(encodeHeaderLine(name, `${headers[name]}`, closingBoundary));
    }
    lines.push("");
  }

  const payload = base64.encode(data);
  for (let i = 0; i < payload.length; i += lineLength) {
    lines.push(payload.slice(i, i + lineLength));
  }
  lines.push(closingBoundary);
  return `${lines.join(newline)}${newline}`;
}

/**
 * Encodes multiple PEM blocks into one PEM bundle. Block headers take precedence over global headers.
 * @throws {@link TypeError} If a selected header fails the validation rules for {@link encode}.
 */
export function encodeMany(blocks: readonly PemEncodeBlock[], options: PemEncodeOptions = {}): string {
  return blocks
    .map(({ label, data, headers, headerEntries }) =>
      encode(label, data, {
        ...options,
        headers: headers ?? options.headers,
        headerEntries: headerEntries ?? (headers ? undefined : options.headerEntries),
      }),
    )
    .join("");
}

function toBlock({ label, data, headers, headerEntries }: MatchedPemBlock): PemBlock {
  return headerEntries ? { label, data, headers, headerEntries } : { label, data, headers };
}

/** Decodes PEM text into the contained blocks. */
export function decode(text: string, options: PemDecodeOptions = {}): PemBlock[] {
  return collectBlocks(text, options).map(toBlock);
}

/** Finds the first PEM block with the requested label. */
export function find(text: string, label: string, options: Pick<PemDecodeOptions, "includeHeaderEntries"> = {}): PemBlock | undefined {
  const [block] = collectBlocks(text, { label, includeHeaderEntries: options.includeHeaderEntries }, true);
  return block && toBlock(block);
}

/** Finds all PEM blocks with the requested label. */
export function findAll(text: string, label: string, options: Pick<PemDecodeOptions, "includeHeaderEntries"> = {}): PemBlock[] {
  return decode(text, { label, includeHeaderEntries: options.includeHeaderEntries });
}

/** Decodes the first matching PEM block. */
export function decodeFirst(text: string, label?: string): Uint8Array {
  const [block] = collectBlocks(text, { label, strict: true }, true);
  return block.data;
}

/**
 * Parses the first matching PEM block and preserves its formatting metadata.
 * @throws {@link TypeError} If a normalized header line contains the block's closing boundary.
 */
export function parse(text: string, options: PemDecodeOptions = {}): ParsedBytes<PemFormat> {
  const [block] = collectBlocks(text, { ...options, strict: true }, true);
  const format: PemFormat = {
    label: block.label,
    headers: block.headers,
    lineLength: block.lineLength,
    newline: block.newline,
  };
  if (block.headerEntries) {
    format.headerEntries = block.headerEntries;
  }

  return {
    bytes: block.data,
    format,
    normalized: encode(block.label, block.data, format),
  };
}

/**
 * Formats bytes with preserved PEM metadata.
 * @throws {@link TypeError} If a selected header fails the validation rules for {@link encode}.
 */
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
  is: hasPemBegin,
  parse,
};
