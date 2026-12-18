import type { BufferSourceLike } from "../bytes/index.js";
import { toUint8Array } from "../bytes/index.js";

type Encoding = "base64" | "base64url";

interface NodeBufferConstructor {
  isEncoding?(encoding: string): boolean;
  from(data: ArrayBufferLike, byteOffset: number, byteLength: number): { toString(encoding: string): string };
  from(data: string, encoding: string): Uint8Array;
}

function nodeBuffer(encoding: Encoding): NodeBufferConstructor | undefined {
  const buffer = (globalThis as unknown as { Buffer?: NodeBufferConstructor }).Buffer;
  // Some Buffer polyfills support only standard Base64.
  return encoding === "base64" || buffer?.isEncoding?.(encoding) ? buffer : undefined;
}

/** Encodes the requested byte range when Buffer supports the selected alphabet. */
export function encodeBuffer(data: BufferSourceLike, encoding: Encoding): string | undefined {
  const buffer = nodeBuffer(encoding);
  if (!buffer) {
    return undefined;
  }

  const bytes = toUint8Array(data);
  return buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString(encoding);
}

/** Decodes validated text when Buffer supports the selected alphabet. */
export function decodeBuffer(text: string, encoding: Encoding): Uint8Array | undefined {
  const buffer = nodeBuffer(encoding);
  if (!buffer) {
    return undefined;
  }

  const bytes = buffer.from(text, encoding);
  // Small Node buffers can share a pool. Only reuse a buffer that holds exactly the decoded bytes.
  return bytes.byteLength === bytes.buffer.byteLength ? new Uint8Array(bytes.buffer) : new Uint8Array(bytes);
}
