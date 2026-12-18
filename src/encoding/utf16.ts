import type { BufferSourceLike } from "../bytes/index.js";
import { toUint8Array } from "../bytes/index.js";

// Bound the number of arguments passed to String.fromCharCode.
const CHUNK_SIZE = 8192;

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

/** Decodes UTF-16 bytes into text. */
export function decode(data: BufferSourceLike, options: Utf16Options = {}): string {
  const bytes = toUint8Array(data);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const littleEndian = options.littleEndian ?? false;
  const chunks: string[] = [];
  const units: number[] = [];
  for (let start = 0; start < view.byteLength; start += CHUNK_SIZE * 2) {
    const end = Math.min(start + CHUNK_SIZE * 2, view.byteLength);
    let count = 0;
    for (let offset = start; offset < end; offset += 2) {
      units[count++] = view.getUint16(offset, littleEndian);
    }
    units.length = count;
    const chunk = String.fromCharCode.apply(null, units);
    if (start === 0 && end === view.byteLength) {
      return chunk;
    }
    chunks.push(chunk);
  }
  return chunks.join("");
}

/** UTF-16 codec helpers. */
export const utf16 = { encode, decode } as const;
