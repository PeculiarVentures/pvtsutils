import { describe, expect, it } from "vitest";

import { includes, indexOf, lastIndexOf } from "./sequence.js";

describe("byte pattern search", () => {
  it("finds overlapping matches inside a nonzero-offset view", () => {
    const data = new DataView(new Uint8Array([9, 0, 1, 0, 1, 0, 1, 0, 9]).buffer, 1, 7);
    const pattern = new Uint8Array([9, 0, 1, 0, 9]).subarray(1, 4);

    expect(indexOf(data, pattern, { start: 1.9, end: 5 })).toBe(2);
    expect(lastIndexOf(data, pattern, { start: 6, end: 2 })).toBe(2);
    expect(indexOf(data, pattern, { start: 1, end: 4 })).toBe(-1);
    expect(lastIndexOf(data, pattern, { start: 6, end: 3 })).toBe(-1);
    expect(indexOf(data, "", { start: 5, end: 1 })).toBe(5);
    expect(lastIndexOf(data, "", { start: 1, end: 5 })).toBe(1);
  });

  it("skips repeated prefixes without crossing a range boundary", () => {
    const data = new Uint8Array(128 * 1024);
    const needle = new Uint8Array(512);
    needle[511] = 1;

    expect(includes(data, needle)).toBe(false);
    expect(lastIndexOf(data, needle)).toBe(-1);

    data[1023] = 1;
    expect(indexOf(data, needle, { end: 1024 })).toBe(512);
    expect(lastIndexOf(data, needle, { end: 512 })).toBe(512);
    expect(includes(data, needle, { end: 1023 })).toBe(false);
    expect(lastIndexOf(data, needle, { end: 513 })).toBe(-1);
  });

  it("resumes after long partial matches in both directions", () => {
    const data = Uint8Array.from({ length: 8192 }, (_, i) => i % 2);
    const needle = data.slice(0, 256);
    needle[254] = 1;
    expect(indexOf(data, needle)).toBe(-1);
    expect(lastIndexOf(data, needle)).toBe(-1);

    data.set(needle, 2048);
    data.set(needle, 4096);
    expect(indexOf(data, needle, { start: 1 })).toBe(2048);
    expect(lastIndexOf(data, needle, { end: 1 })).toBe(4096);
    expect(includes(data, needle, { start: 2049, end: 4096 })).toBe(false);
  });

  it("matches a short marker among dense candidates", () => {
    const data = Uint8Array.from({ length: 2048 }, (_, i) => i % 2);
    data[1024] = 1;
    const needle = new Uint8Array([0, 1, 1]);

    expect(indexOf(data, needle)).toBe(1022);
    expect(lastIndexOf(data, needle)).toBe(1022);
  });
});
