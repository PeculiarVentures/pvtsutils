import type { BufferSourceLike } from "../bytes/index.js";
import { toUint8Array } from "../bytes/index.js";
import type { ParsedBytes } from "../converters/types.js";

const CHUNK_SIZE = 8192;
const LOWER_PAIRS = Array.from({ length: 256 }, (_, byte) => byte.toString(16).padStart(2, "0"));
const UPPER_PAIRS = LOWER_PAIRS.map((pair) => pair.toUpperCase());
const HEX_VALUES = new Int8Array(128).fill(-1);
for (let value = 0; value < 16; value++) {
  const digit = value.toString(16);
  HEX_VALUES[digit.charCodeAt(0)] = value;
  HEX_VALUES[digit.toUpperCase().charCodeAt(0)] = value;
}

const COMMON_SEPARATORS = [" ", "\t", "\n", "\r", ":", "-", "."] as const;

/** Hex casing modes used by format-aware helpers. */
export type HexCase = "lower" | "upper";

/** Options that control hexadecimal decoding. */
export interface HexDecodeOptions {
  allowPrefix?: boolean;
  allowOddLength?: boolean;
  separators?: readonly string[] | "common" | "none";
  strict?: boolean;
}

/** Grouping information for formatted hexadecimal output. */
export interface HexGroupFormat {
  size: number;
  separator: string;
}

/** Line wrapping information for formatted hexadecimal output. */
export interface HexLineFormat {
  bytesPerLine: number;
  separator?: "\n" | "\r\n";
}

/** Options that control hexadecimal encoding. */
export interface HexEncodeOptions {
  case?: HexCase;
  prefix?: "" | "0x";
  group?: HexGroupFormat;
  line?: HexLineFormat;
}

/** Preserved formatting metadata for parsed hexadecimal text. */
export interface HexFormat {
  case: HexCase;
  prefix: "" | "0x";
  group?: HexGroupFormat;
  line?: {
    bytesPerLine: number;
    separator: "\n" | "\r\n";
  };
}

function resolveSeparators(options: HexDecodeOptions): readonly string[] {
  if (options.separators === "none") {
    return [];
  }
  if (!options.separators || options.separators === "common") {
    return COMMON_SEPARATORS;
  }
  const separators = [...options.separators].sort((left, right) => right.length - left.length);
  for (const separator of separators) {
    if (!separator) {
      throw new TypeError("Hex separators must be non-empty strings");
    }
  }
  return separators;
}

function matchSeparator(text: string, index: number, separators: readonly string[]): string | undefined {
  for (const separator of separators) {
    if (text.startsWith(separator, index)) {
      return separator;
    }
  }
  return undefined;
}

function detectCase(text: string): HexCase {
  const hasUpper = /[A-F]/.test(text);
  const hasLower = /[a-f]/.test(text);
  return hasUpper && !hasLower ? "upper" : "lower";
}

function detectLineSeparator(text: string): "\n" | "\r\n" | undefined {
  const match = /\r\n|\n/.exec(text);
  if (!match) {
    return undefined;
  }
  return match[0] === "\r\n" ? "\r\n" : "\n";
}

function compactForDetection(text: string): string {
  return text.replace(/[^0-9a-f]/gi, "");
}

function detectGroup(text: string): HexGroupFormat | undefined {
  // Check one run at a time so a long grouped line needs no array of matches.
  let firstLength = 0;
  let lastLength = 0;
  let separator = "";
  let count = 0;
  for (const [run] of text.matchAll(/[0-9A-Fa-f]+|[^0-9A-Fa-f]+/g)) {
    if (count % 2 === 0) {
      // Only the final group may be shorter than the first.
      if (lastLength !== firstLength || run.length % 2 !== 0) {
        return undefined;
      }
      firstLength ||= run.length;
      lastLength = run.length;
    } else {
      separator ||= run;
      if (run !== separator) {
        return undefined;
      }
    }
    count++;
  }

  return count >= 3 && lastLength <= firstLength ? { size: firstLength / 2, separator } : undefined;
}

function detectFormat(text: string): HexFormat {
  const trimmed = text.trim();
  const prefix = /^0x/i.test(trimmed) ? "0x" : "";
  const body = prefix ? trimmed.slice(2) : trimmed;
  const lineSeparator = detectLineSeparator(body);
  const lines = body.split(/\r\n|\n/).filter((line) => line.length > 0);
  const sampleLine = lines[0]?.trim() ?? "";
  const group = detectGroup(sampleLine);
  const format: HexFormat = {
    case: detectCase(trimmed),
    prefix,
  };

  if (group) {
    format.group = group;
  }

  if (lineSeparator && lines.length > 1) {
    const firstLineBytes = compactForDetection(lines[0] ?? "").length / 2;
    if (firstLineBytes > 0 && lines.slice(0, -1).every((line) => compactForDetection(line).length / 2 === firstLineBytes)) {
      format.line = {
        bytesPerLine: firstLineBytes,
        separator: lineSeparator,
      };
    }
  }

  return format;
}

function isHexDigit(code: number): boolean {
  return code < HEX_VALUES.length && (HEX_VALUES[code] ?? -1) >= 0;
}

function removeSeparators(text: string, firstNonDigit: number, separators: readonly string[], strict: boolean): string {
  const chunks: string[] = [];
  const digits: string[] = [];
  let runStart = 0;
  for (let index = firstNonDigit; index < text.length;) {
    if (isHexDigit(text.charCodeAt(index))) {
      digits.push(text[index]);
      if (digits.length === CHUNK_SIZE) {
        chunks.push(digits.join(""));
        digits.length = 0;
      }
      index++;
      continue;
    }
    const separator = matchSeparator(text, index, separators);
    if (!separator) {
      throw new TypeError("Input is not valid hexadecimal text");
    }
    if (strict && index === runStart) {
      throw new TypeError("Hexadecimal text contains misplaced separators");
    }
    index += separator.length;
    runStart = index;
  }
  if (strict && runStart === text.length) {
    throw new TypeError("Hexadecimal text must not end with a separator");
  }

  chunks.push(digits.join(""));
  return text.slice(0, firstNonDigit) + chunks.join("");
}

function validateText(text: string, options: HexDecodeOptions): string {
  const allowPrefix = options.allowPrefix ?? true;
  const separators = resolveSeparators(options);

  let working = text.trim();
  if (/^0x/i.test(working)) {
    if (!allowPrefix) {
      throw new TypeError("Hexadecimal text must not include a 0x prefix");
    }
    working = working.slice(2);
  }

  for (let index = 0; index < working.length; index++) {
    if (!isHexDigit(working.charCodeAt(index))) {
      working = removeSeparators(working, index, separators, options.strict ?? false);
      break;
    }
  }

  if (working.length % 2 !== 0) {
    if (!options.allowOddLength) {
      throw new TypeError("Hexadecimal text must contain an even number of characters");
    }
    working = `0${working}`;
  }

  return working;
}

/** Removes separators and normalizes hexadecimal text. */
export function normalize(text: string, options: HexDecodeOptions = {}): string {
  return validateText(text, options).toLowerCase();
}

/** Checks whether a value is normalized hexadecimal text. */
export function is(text: unknown, options: HexDecodeOptions = {}): text is string {
  if (typeof text !== "string") {
    return false;
  }
  try {
    validateText(text, options);
    return true;
  } catch {
    return false;
  }
}

/** Encodes buffer data as formatted hexadecimal text. */
export function encode(data: BufferSourceLike, options: HexEncodeOptions = {}): string {
  const bytes = toUint8Array(data);
  const { line, group } = options;
  if (line && (!Number.isInteger(line.bytesPerLine) || line.bytesPerLine < 1)) {
    throw new RangeError("Hex bytesPerLine must be a positive integer");
  }
  // With line wrapping, empty input produces no lines that use the group size.
  if (group && (!line || bytes.length > 0) && (!Number.isInteger(group.size) || group.size < 1)) {
    throw new RangeError("Hex group size must be a positive integer");
  }

  const pairs = options.case === "upper" ? UPPER_PAIRS : LOWER_PAIRS;
  const chunks: string[] = [];
  const chunk: string[] = [];
  let lineStart = 0;
  for (let index = 0; index < bytes.length; index++) {
    const column = index - lineStart;
    if (line && column === line.bytesPerLine) {
      chunk.push(line.separator ?? "\n");
      lineStart = index;
    } else if (group && column > 0 && column % group.size === 0) {
      chunk.push(group.separator);
    }
    chunk.push(pairs[bytes[index]]);
    if (chunk.length >= CHUNK_SIZE) {
      chunks.push(chunk.join(""));
      chunk.length = 0;
    }
  }
  chunks.push(chunk.join(""));
  return `${options.prefix ?? ""}${chunks.join("")}`;
}

function decodeDigits(digits: string): Uint8Array {
  const result = new Uint8Array(digits.length / 2);
  for (let i = 0; i < result.length; i++) {
    const high = HEX_VALUES[digits.charCodeAt(i * 2)];
    const low = HEX_VALUES[digits.charCodeAt(i * 2 + 1)];
    result[i] = (high << 4) | low;
  }
  return result;
}

/** Decodes hexadecimal text into bytes. */
export function decode(text: string, options: HexDecodeOptions = {}): Uint8Array {
  return decodeDigits(validateText(text, options));
}

/** Parses hexadecimal text into bytes plus detected formatting metadata. */
export function parse(text: string, options: HexDecodeOptions = {}): ParsedBytes<HexFormat> {
  const normalized = normalize(text, options);
  return {
    bytes: decodeDigits(normalized),
    format: detectFormat(text),
    normalized,
  };
}

/** Formats bytes using preserved hexadecimal formatting metadata. */
export function format(data: BufferSourceLike, value: HexFormat): string {
  return encode(data, value);
}

/** Reusable hexadecimal formatting presets. */
export const formats = {
  compact: Object.freeze({} as HexEncodeOptions),
  upper: Object.freeze({ case: "upper" } as HexEncodeOptions),
  colon: Object.freeze({ group: { size: 1, separator: ":" } } as HexEncodeOptions),
  colonUpper: Object.freeze({ case: "upper", group: { size: 1, separator: ":" } } as HexEncodeOptions),
  groupsOf4: Object.freeze({ group: { size: 4, separator: " " } } as HexEncodeOptions),
  prefixed: Object.freeze({ prefix: "0x" } as HexEncodeOptions),
} as const;

/** Hexadecimal codec helpers. */
export const hex = { encode, decode, format, formats, is, normalize, parse } as const;
