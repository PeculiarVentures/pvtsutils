import type { BufferSourceLike } from "../bytes/index.js";
import { toUint8Array } from "../bytes/index.js";

// Bound the number of arguments passed to String.fromCharCode.
const CHUNK_BYTES = 8192 * 2;

/** Options that control UTF-16 endianness. */
export interface Utf16Options {
  littleEndian?: boolean;
}

/** Encodes UTF-16 text into bytes. */
export function encode(text: string, options: Utf16Options = {}): Uint8Array {
  const result = new ArrayBuffer(text.length * 2);
  const view = new DataView(result);
  for (let i = 0; i < text.length; i++) {
    view.setUint16(i * 2, text.charCodeAt(i), options.littleEndian ?? false);
  }
  return new Uint8Array(result);
}

function decodeChunk(view: DataView, start: number, end: number, littleEndian: boolean, units: number[]): string {
  let count = 0;
  for (let offset = start; offset < end; offset += 2) {
    units[count++] = view.getUint16(offset, littleEndian);
  }
  units.length = count;
  return Reflect.apply(String.fromCharCode, null, units);
}

/** Decodes UTF-16 bytes into text. */
export function decode(data: BufferSourceLike, options: Utf16Options = {}): string {
  const bytes = toUint8Array(data);
  const byteLength = bytes.byteLength;
  if (byteLength === 0) {
    return "";
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, byteLength);
  if (byteLength % 2 !== 0) {
    // Preserve the native DataView error for an incomplete code unit.
    view.getUint16(byteLength - 1);
  }
  const littleEndian = options.littleEndian ?? false;
  const units: number[] = [];
  if (byteLength <= CHUNK_BYTES) {
    return decodeChunk(view, 0, byteLength, littleEndian, units);
  }

  const chunks: string[] = [];
  for (let start = 0; start < byteLength; start += CHUNK_BYTES) {
    const end = Math.min(start + CHUNK_BYTES, byteLength);
    chunks.push(decodeChunk(view, start, end, littleEndian, units));
  }
  return chunks.join("");
}

/** UTF-16 codec helpers. */
export const utf16 = { encode, decode } as const;
