import type { BufferSourceLike } from "../bytes/index.js";
import { decodeBuffer, encodeBuffer } from "./base64-buffer.js";
import { encode as encodeBinary, decode as decodeBinary } from "./binary.js";

const BASE64_REGEX = /^[A-Za-z0-9+/]*={0,2}$/;

declare function btoa(data: string): string;
declare function atob(data: string): string;

/** Options that control Base64 encoding. */
export interface Base64EncodeOptions {
  readonly __base64EncodeOptionsBrand?: never;
}

/** Options that control Base64 decoding. */
export interface Base64DecodeOptions {
  readonly __base64DecodeOptionsBrand?: never;
}

/** Removes whitespace from Base64 text. */
export function normalize(text: string): string {
  return text.replace(/[\n\r\t ]/g, "");
}

/** Pads Base64 text to a multiple of four characters. */
export function pad(text: string): string {
  const remainder = text.length % 4;
  return remainder ? text + "=".repeat(4 - remainder) : text;
}

function isNormalized(text: string): boolean {
  // Repeating a four-character group in the regexp can overflow the stack on large inputs.
  return text.length % 4 === 0 && BASE64_REGEX.test(text);
}

/** Checks whether a value is valid Base64 text. */
export function is(text: unknown): text is string {
  return typeof text === "string" && isNormalized(normalize(text));
}

/** Encodes buffer data as Base64 text. */
export function encode(data: BufferSourceLike, _options?: Base64EncodeOptions): string {
  return encodeBuffer(data, "base64") ?? btoa(encodeBinary(data));
}

/** Decodes Base64 text into bytes. */
export function decode(text: string, _options?: Base64DecodeOptions): Uint8Array {
  const normalized = normalize(text);
  if (!isNormalized(normalized)) {
    throw new TypeError("Input is not valid Base64 text");
  }

  return decodeBuffer(normalized, "base64") ?? decodeBinary(atob(normalized));
}

/** Base64 codec helpers. */
export const base64 = { encode, decode, is, normalize, pad } as const;
