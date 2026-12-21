declare const TextEncoder: new () => { encode(text: string): Uint8Array };

import { toUint8Array, toUint8ArrayCopy } from "./buffer-source.js";
import type { BufferSourceLike } from "./types.js";

/** String or byte pattern accepted by the byte search helpers. */
export type BytePattern = BufferSourceLike | string;

/** Options shared by the stateless byte search helpers. */
export interface ByteSearchOptions {
  /**
   * Start offset for forward search.
   * For reverse search this is the upper bound / starting point.
   */
  start?: number;

  /**
   * End offset, exclusive.
   * For reverse search this is the lower bound.
   */
  end?: number;

  /**
   * Encoding used when pattern is a string.
   * Defaults to ASCII for marker-style byte searches.
   */
  encoding?: "ascii" | "utf8";
}

function clampIndex(value: number | undefined, fallback: number, length: number): number {
  const normalized = Number.isFinite(value) ? Math.trunc(value as number) : fallback;
  if (normalized <= 0) {
    return 0;
  }
  if (normalized >= length) {
    return length;
  }
  return normalized;
}

function normalizeForwardRange(length: number, options?: ByteSearchOptions): [number, number] {
  const start = clampIndex(options?.start, 0, length);
  const end = clampIndex(options?.end, length, length);
  return end >= start ? [start, end] : [start, start];
}

function normalizeReverseRange(length: number, options?: ByteSearchOptions): [number, number] {
  const start = clampIndex(options?.start, length, length);
  const end = clampIndex(options?.end, 0, length);
  return start >= end ? [end, start] : [start, start];
}

function normalizeSliceIndex(value: number | undefined, fallback: number, length: number): number {
  const normalized = Number.isFinite(value) ? Math.trunc(value as number) : fallback;
  if (normalized < 0) {
    return Math.max(length + normalized, 0);
  }
  if (normalized > length) {
    return length;
  }
  return normalized;
}

function encodeAscii(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    bytes[i] = text.charCodeAt(i) & 0xff;
  }
  return bytes;
}

function encodeUtf8(text: string): Uint8Array {
  return new TextEncoder().encode(text) as Uint8Array;
}

function toPatternBytes(pattern: BytePattern, options?: Pick<ByteSearchOptions, "encoding">): Uint8Array {
  if (typeof pattern === "string") {
    return options?.encoding === "utf8" ? encodeUtf8(pattern) : encodeAscii(pattern);
  }
  return toUint8Array(pattern);
}

function bytesEqualAt(data: Uint8Array, pattern: Uint8Array, offset: number): boolean {
  for (let index = 0; index < pattern.byteLength; index++) {
    if (data[offset + index] !== pattern[index]) {
      return false;
    }
  }
  return true;
}

// Knuth-Morris-Pratt fallback for repeated partial matches. Read both inputs
// in search order so a reverse search can stop at the first match too.
function searchKmp(bytes: Uint8Array, needle: Uint8Array, offset: number, reverse: boolean): number {
  const step = reverse ? -1 : 1;
  const first = reverse ? needle.length - 1 : 0;
  const prefix = new Uint32Array(needle.length);
  let matched = 0;

  for (let i = 1; i < needle.length; i++) {
    const byte = needle[first + step * i];
    while (matched > 0 && byte !== needle[first + step * matched]) {
      matched = prefix[matched - 1];
    }
    if (byte === needle[first + step * matched]) {
      matched++;
    }
    prefix[i] = matched;
  }

  matched = 0;
  for (let i = offset + first; i >= 0 && i < bytes.length; i += step) {
    while (matched > 0 && bytes[i] !== needle[first + step * matched]) {
      matched = prefix[matched - 1];
    }
    if (bytes[i] === needle[first + step * matched]) {
      matched++;
      if (matched === needle.length) {
        return reverse ? i : i - matched + 1;
      }
    }
  }
  return -1;
}

function search(data: Uint8Array, needle: Uint8Array, rangeStart: number, rangeEnd: number, reverse: boolean): number {
  if (needle.length === 0) {
    return reverse ? rangeEnd : rangeStart;
  }

  const last = rangeEnd - rangeStart - needle.length;
  if (last < 0) {
    return -1;
  }

  if (last === 0) {
    return bytesEqualAt(data, needle, rangeStart) ? rangeStart : -1;
  }

  const bytes = rangeStart === 0 && rangeEnd === data.length ? data : data.subarray(rangeStart, rangeEnd);
  let offset = reverse ? last : 0;
  let anchor = 0;
  const step = reverse ? -1 : 1;
  // Allow a couple of full comparisons, then favor a direct scan if
  // partial matches cost more than one comparison per 32 input bytes.
  let budget = bytes.length / 32 + 2 * needle.length;
  while (offset >= 0 && offset <= last) {
    // Skip to the next candidate where the previously mismatching byte agrees.
    const at = reverse ? bytes.lastIndexOf(needle[anchor], offset + anchor) : bytes.indexOf(needle[anchor], offset + anchor);
    offset = at - anchor;
    if (offset < 0 || offset > last) {
      return -1;
    }

    let matched = 0;
    while (matched < needle.length && bytes[offset + matched] === needle[matched]) {
      matched++;
    }
    if (matched === needle.length) {
      return rangeStart + offset;
    }
    anchor = matched;
    offset += step;
    budget -= matched + 1;
    if (budget < 0) {
      break;
    }
  }

  const found = scanDense(bytes, needle, offset, reverse);
  return found < 0 ? -1 : rangeStart + found;
}

// Scan dense candidates directly. Only build a KMP table if a long
// prefix matches, keeping the number of comparisons per offset bounded.
function scanDense(bytes: Uint8Array, needle: Uint8Array, offset: number, reverse: boolean): number {
  const prefix = needle.length > 16 ? needle.subarray(0, 16) : needle;
  const tail = needle.length - 1;
  const firstByte = needle[0];
  const lastByte = needle[tail];
  const last = bytes.length - needle.length;
  const step = reverse ? -1 : 1;
  for (; offset >= 0 && offset <= last; offset += step) {
    if (bytes[offset] === firstByte && bytes[offset + tail] === lastByte && bytesEqualAt(bytes, prefix, offset)) {
      return prefix === needle ? offset : searchKmp(bytes, needle, offset, reverse);
    }
  }
  return -1;
}

/**
 * Searches for the first occurrence of a byte pattern within the requested range.
 * Returns the absolute byte offset or `-1` when the pattern is not found.
 */
export function indexOf(data: BufferSourceLike, pattern: BytePattern, options?: ByteSearchOptions): number {
  const bytes = toUint8Array(data);
  const needle = toPatternBytes(pattern, options);
  const [rangeStart, rangeEnd] = normalizeForwardRange(bytes.byteLength, options);
  return search(bytes, needle, rangeStart, rangeEnd, false);
}

/**
 * Searches backwards for the last occurrence of a byte pattern within the requested range.
 * Returns the absolute byte offset or `-1` when the pattern is not found.
 */
export function lastIndexOf(data: BufferSourceLike, pattern: BytePattern, options?: ByteSearchOptions): number {
  const bytes = toUint8Array(data);
  const needle = toPatternBytes(pattern, options);
  const [rangeStart, rangeEnd] = normalizeReverseRange(bytes.byteLength, options);
  return search(bytes, needle, rangeStart, rangeEnd, true);
}

/** Returns `true` when the pattern exists anywhere in the requested range. */
export function includes(data: BufferSourceLike, pattern: BytePattern, options?: ByteSearchOptions): boolean {
  return indexOf(data, pattern, options) !== -1;
}

/** Returns `true` when the byte sequence starts with the requested pattern. */
export function startsWith(data: BufferSourceLike, pattern: BytePattern, options?: Pick<ByteSearchOptions, "encoding">): boolean {
  const bytes = toUint8Array(data);
  const needle = toPatternBytes(pattern, options);

  if (needle.byteLength > bytes.byteLength) {
    return false;
  }

  return bytesEqualAt(bytes, needle, 0);
}

/** Returns `true` when the byte sequence ends with the requested pattern. */
export function endsWith(data: BufferSourceLike, pattern: BytePattern, options?: Pick<ByteSearchOptions, "encoding">): boolean {
  const bytes = toUint8Array(data);
  const needle = toPatternBytes(pattern, options);

  if (needle.byteLength > bytes.byteLength) {
    return false;
  }

  return bytesEqualAt(bytes, needle, bytes.byteLength - needle.byteLength);
}

/**
 * Returns a Uint8Array view over the requested byte range.
 * Negative indexes follow `Array.prototype.slice` semantics.
 */
export function slice(data: BufferSourceLike, start?: number, end?: number): Uint8Array {
  const bytes = toUint8Array(data);
  const normalizedStart = normalizeSliceIndex(start, 0, bytes.byteLength);
  const normalizedEnd = normalizeSliceIndex(end, bytes.byteLength, bytes.byteLength);

  if (normalizedEnd <= normalizedStart) {
    return bytes.subarray(normalizedStart, normalizedStart);
  }

  return bytes.subarray(normalizedStart, normalizedEnd);
}

/** Returns the last `length` bytes of the input as a Uint8Array view. */
export function tail(data: BufferSourceLike, length: number): Uint8Array {
  const bytes = toUint8Array(data);
  const normalizedLength = Number.isFinite(length) ? Math.max(0, Math.trunc(length)) : 0;

  if (normalizedLength >= bytes.byteLength) {
    return bytes;
  }

  return bytes.subarray(bytes.byteLength - normalizedLength);
}

/** Returns a new Uint8Array copy that never shares memory with the input. */
export function copy(data: BufferSourceLike): Uint8Array {
  return toUint8ArrayCopy(data);
}

/** Compares two byte sequences lexicographically. */
export function compare(a: BufferSourceLike, b: BufferSourceLike): -1 | 0 | 1 {
  const left = toUint8Array(a);
  const right = toUint8Array(b);
  const limit = Math.min(left.byteLength, right.byteLength);

  for (let index = 0; index < limit; index++) {
    if (left[index] < right[index]) {
      return -1;
    }
    if (left[index] > right[index]) {
      return 1;
    }
  }

  if (left.byteLength < right.byteLength) {
    return -1;
  }
  if (left.byteLength > right.byteLength) {
    return 1;
  }
  return 0;
}
