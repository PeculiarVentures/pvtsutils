import type { BufferSourceLike } from "../bytes/index.js";
import { toUint8Array } from "../bytes/index.js";

/** Options that control unsigned integer encoding. */
export interface UintEncodeOptions {
  /** Bits stored in each output byte, from 1 to 8. Defaults to 8; use 7 for base-128 digits. */
  bitsPerByte?: number;
  /** Exact output length in bytes. The value is left-padded with zero digits. */
  length?: number;
}

/** Options that control unsigned integer decoding. */
export interface UintDecodeOptions {
  /** Bits stored in each input byte, from 1 to 8. Defaults to 8; use 7 for base-128 digits. */
  bitsPerByte?: number;
}

function resolveBits(bitsPerByte = 8): number {
  if (!Number.isInteger(bitsPerByte) || bitsPerByte < 1 || bitsPerByte > 8) {
    throw new RangeError("bitsPerByte must be an integer from 1 to 8");
  }
  return bitsPerByte;
}

function allocateDigits(size: number, length = size): Uint8Array {
  if (!Number.isInteger(length) || length < 0) {
    throw new RangeError("length must be a non-negative integer");
  }
  if (size > length) {
    throw new RangeError(`Value does not fit into ${length} byte(s)`);
  }
  return new Uint8Array(length);
}

// Six hex digits plus at most seven leftover bits fit in a signed 32-bit accumulator.
const CHUNK_BITS = 24;
const CHUNK_HEX_DIGITS = CHUNK_BITS / 4;

function encodeBigInt(value: bigint, bits: number, length: number | undefined): Uint8Array {
  const hex = value.toString(16);
  let offset = hex.length % CHUNK_HEX_DIGITS || CHUNK_HEX_DIGITS;
  let accumulator = Number.parseInt(hex.slice(0, offset), 16);
  const remainingBits = (hex.length - offset) * 4;
  const bitLength = 32 - Math.clz32(accumulator) + remainingBits;
  const size = Math.max(1, Math.ceil(bitLength / bits));
  const result = allocateDigits(size, length);
  const mask = (1 << bits) - 1;

  // Include only the leading zero bits needed to align the first digit.
  let available = size * bits - remainingBits;
  for (let i = result.length - size; i < result.length; i++) {
    if (available < bits) {
      const chunk = Number.parseInt(hex.slice(offset, offset + CHUNK_HEX_DIGITS), 16);
      offset += CHUNK_HEX_DIGITS;
      accumulator = (accumulator << CHUNK_BITS) | chunk;
      available += CHUNK_BITS;
    }
    available -= bits;
    result[i] = (accumulator >>> available) & mask;
    accumulator &= (1 << available) - 1;
  }
  return result;
}

/** Encodes a non-negative integer as big-endian digits of `bitsPerByte` bits. Zero encodes as one byte. */
export function encode(value: number | bigint, options: UintEncodeOptions = {}): Uint8Array {
  const bits = resolveBits(options.bitsPerByte);
  if (typeof value === "bigint") {
    if (value < 0n) {
      throw new RangeError("Unsigned integer must not be negative");
    }
    return encodeBigInt(value, bits, options.length);
  }

  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError("Unsigned integer must be a non-negative safe integer; use bigint for larger values");
  }
  const digits: number[] = [];
  const radix = 2 ** bits;
  do {
    digits.push(value % radix);
    value = Math.floor(value / radix);
  } while (value > 0);

  const result = allocateDigits(digits.length, options.length);
  result.set(digits.reverse(), result.length - digits.length);
  return result;
}

function invalidDigitError(digit: number, bits: number): RangeError {
  return new RangeError(`Byte 0x${digit.toString(16)} exceeds ${bits} bits`);
}

/** Decodes big-endian digits into a bigint. An empty input decodes as zero. */
export function decodeBigInt(data: BufferSourceLike, options: UintDecodeOptions = {}): bigint {
  const bits = resolveBits(options.bitsPerByte);
  const bytes = toUint8Array(data);
  let start = 0;
  while (start < bytes.length && bytes[start] === 0) {
    start++;
  }
  const bitLength = (bytes.length - start) * bits;
  if (bitLength <= 53) {
    return BigInt(decodeNumber(bytes, bits, start));
  }

  const radix = 1 << bits;
  const chunks: string[] = [];
  // Left-pad the first chunk so the last digit ends on a chunk boundary.
  let available = (CHUNK_BITS - (bitLength % CHUNK_BITS)) % CHUNK_BITS;
  let accumulator = 0;
  for (let i = start; i < bytes.length; i++) {
    const digit = bytes[i];
    if (digit >= radix) {
      throw invalidDigitError(digit, bits);
    }
    accumulator = (accumulator << bits) | digit;
    available += bits;
    if (available >= CHUNK_BITS) {
      available -= CHUNK_BITS;
      chunks.push((accumulator >>> available).toString(16).padStart(CHUNK_HEX_DIGITS, "0"));
      accumulator &= (1 << available) - 1;
    }
  }
  return BigInt(`0x${chunks.join("")}`);
}

function decodeNumber(bytes: Uint8Array, bits: number, start: number): number {
  const radix = 2 ** bits;
  let result = 0;
  for (let i = start; i < bytes.length; i++) {
    const digit = bytes[i];
    if (digit >= radix) {
      throw invalidDigitError(digit, bits);
    }
    if (result > (Number.MAX_SAFE_INTEGER - digit) / radix) {
      throw new RangeError("Value exceeds Number.MAX_SAFE_INTEGER; use decodeBigInt instead");
    }
    result = result * radix + digit;
  }
  return result;
}

/** Decodes big-endian digits into a number. Throws a RangeError when the value is not a safe integer. */
export function decode(data: BufferSourceLike, options: UintDecodeOptions = {}): number {
  const bits = resolveBits(options.bitsPerByte);
  return decodeNumber(toUint8Array(data), bits, 0);
}

/** Unsigned big-endian integer codec helpers. */
export const uint = { encode, decode, decodeBigInt } as const;
