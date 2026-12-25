import type { BufferSourceLike } from "../bytes/index.js";
import type { ParsedBytes } from "../converters/types.js";

/** A legacy PEM header name and its unfolded value. */
export type PemHeaderEntry = readonly [name: string, value: string];

/** Represents a decoded PEM block with label, data, and optional headers. */
export interface PemBlock {
  readonly label: string;
  readonly data: Uint8Array;
  /** Header values by name. The last value for each name wins. */
  readonly headers?: Readonly<Record<string, string>>;
  /** Headers in source order, including repeats. Present only when requested. */
  readonly headerEntries?: readonly PemHeaderEntry[];
}

/**
 * Options that control PEM encoding.
 * Use nonblank, colon-free header names and unfolded values. Omit line feeds in both fields.
 */
export interface PemEncodeOptions {
  lineLength?: number;
  newline?: "\n" | "\r\n";
  /** Legacy headers to write when ordered entries are absent. */
  headers?: Readonly<Record<string, string>>;
  /** Ordered headers to write in place of `headers`. An empty array omits headers. */
  headerEntries?: readonly PemHeaderEntry[];
}

/** Options that control PEM decoding. */
export interface PemDecodeOptions {
  label?: string;
  strict?: boolean;
  /** Includes ordered header entries, with an empty array for a block without headers. */
  includeHeaderEntries?: boolean;
}

/** Format metadata that can be reused to re-encode PEM text. */
export interface PemFormat extends PemEncodeOptions {
  readonly label: string;
}

/** Input block used by multi-block PEM encoding helpers. Headers follow the rules in {@link PemEncodeOptions}. */
export interface PemEncodeBlock {
  readonly label: string;
  readonly data: BufferSourceLike;
  /** Block headers that take precedence over global header options. */
  readonly headers?: Readonly<Record<string, string>>;
  /** Ordered headers that take precedence over all other header options for this block. */
  readonly headerEntries?: readonly PemHeaderEntry[];
}

/** Encodes and decodes PEM blocks. */
export interface PemCodec {
  /** Encodes a buffer source into a PEM block. */
  encode(label: string, data: BufferSourceLike, options?: PemEncodeOptions): string;
  /** Encodes multiple PEM blocks into a single string. */
  encodeMany(blocks: readonly PemEncodeBlock[], options?: PemEncodeOptions): string;
  /** Decodes PEM text into blocks. */
  decode(text: string, options?: PemDecodeOptions): PemBlock[];
  /** Decodes the first matching PEM block. */
  decodeFirst(text: string, label?: string): Uint8Array;
  /** Finds the first PEM block with the requested label. */
  find(text: string, label: string, options?: Pick<PemDecodeOptions, "includeHeaderEntries">): PemBlock | undefined;
  /** Finds all PEM blocks with the requested label. */
  findAll(text: string, label: string, options?: Pick<PemDecodeOptions, "includeHeaderEntries">): PemBlock[];
  /** Parses the first matching PEM block and preserves the detected formatting. */
  parse(text: string, options?: PemDecodeOptions): ParsedBytes<PemFormat>;
  /** Formats bytes with previously detected PEM metadata. */
  format(data: BufferSourceLike, format: PemFormat): string;
}
