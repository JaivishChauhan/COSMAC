import { describe, expect, it } from "vitest";
import { rsDecodeBlock, rsEncodeBlock } from "@/core/shared/rs-codec";
import { bitsForColours, decodeLattice, latticeCapacity } from "@/core/shared/lattice";
import { encodeSquareBarcode, squareTotalCells } from "@/core/shared/square";
import { SYMBOL_PROFILES } from "@/features/studio/cosmac";

const block = (length: number): Uint8Array =>
  Uint8Array.from({ length }, (_, i) => (i * 37 + 11) & 0xff);

const corrupt = (bytes: Uint8Array, positions: readonly number[], step = 91) => {
  const out = bytes.slice();
  positions.forEach((pos, i) => {
    out[pos] ^= (step + i * 17) & 0xff || 1;
  });
  return out;
};

describe("Reed–Solomon erasures", () => {
  it("repairs twice as many known erasures as unknown errors", () => {
    const data = block(100);
    const encoded = rsEncodeBlock(data, 30);
    const positions = Array.from({ length: 20 }, (_, i) => 5 + i * 6);
    const received = corrupt(encoded, positions);
    expect(() => rsDecodeBlock(received, 30)).toThrow();
    const decoded = rsDecodeBlock(received, 30, positions);
    expect(decoded.data).toEqual(data);
    expect(decoded.errorsCorrected).toBe(20);
  });

  it("combines erasures with unknown errors under the same parity budget", () => {
    const data = block(120);
    const encoded = rsEncodeBlock(data, 30);
    const erasures = Array.from({ length: 10 }, (_, i) => 4 + i * 9);
    const errors = Array.from({ length: 5 }, (_, i) => 100 + i * 5);
    const received = corrupt(encoded, [...erasures, ...errors]);
    const decoded = rsDecodeBlock(received, 30, erasures);
    expect(decoded.data).toEqual(data);
    expect(decoded.errorsCorrected).toBe(15);
  });

  it("rejects more erasures than parity bytes", () => {
    const data = block(80);
    const encoded = rsEncodeBlock(data, 20);
    const positions = Array.from({ length: 21 }, (_, i) => i + 2);
    expect(() => rsDecodeBlock(encoded, 20, positions)).toThrow(/too many erasures/);
  });

  it("still rejects unknown errors beyond the parity budget", () => {
    const data = block(80);
    const encoded = rsEncodeBlock(data, 20);
    const positions = Array.from({ length: 11 }, (_, i) => i * 3 + 1);
    expect(() => rsDecodeBlock(corrupt(encoded, positions), 20)).toThrow(/Reed–Solomon/);
  });

  it("decodes at exactly the parity budget on a full-length block", () => {
    const data = block(225);
    const encoded = rsEncodeBlock(data, 30);
    const erasures = Array.from({ length: 10 }, (_, i) => i * 2);
    const errors = Array.from({ length: 10 }, (_, i) => 236 + i * 2);
    const received = corrupt(encoded, [...erasures, ...errors]);
    expect(encoded.length).toBe(255);
    const decoded = rsDecodeBlock(received, 30, erasures);
    expect(decoded.data).toEqual(data);
    expect(decoded.errorsCorrected).toBe(20);
  });

  it("rejects an erasure-plus-error mix one errata over the budget", () => {
    const data = block(100);
    const encoded = rsEncodeBlock(data, 24);
    const erasures = Array.from({ length: 10 }, (_, i) => i * 7);
    const errors = Array.from({ length: 8 }, (_, i) => 104 + i * 2);
    const received = corrupt(encoded, [...erasures, ...errors]);
    expect(() => rsDecodeBlock(received, 24, erasures)).toThrow(/Reed–Solomon/);
  });
});

const TEXT = Array.from({ length: 100 }, (_, i) =>
  String.fromCharCode(33 + ((i * 53 + 7) % 90)),
).join("");

const makeCode = () =>
  encodeSquareBarcode(TEXT, { colours: 16, ecLevel: "M", field: "rect" });

describe("Lattice soft decoding", () => {
  it("spends erasure positions on the cells the sampler distrusts", () => {
    const code = makeCode();
    const symbols = code.symbols.slice();
    const corrupted = symbols.slice();
    const alternatives = symbols.slice();
    const margins = new Float32Array(symbols.length).fill(1e6);
    const positions = Array.from({ length: 25 }, (_, k) => 40 + k * 12);
    for (const pos of positions) {
      corrupted[pos] = (corrupted[pos] + 5) & 0x0f;
      margins[pos] = 0;
    }

    expect(decodeLattice(corrupted, 4, code.rows, code.cols).ok).toBe(false);
    const decoded = decodeLattice(corrupted, 4, code.rows, code.cols, { alternatives, margins });
    expect(decoded.ok).toBe(true);
    if (decoded.ok) expect(decoded.result.text).toBe(TEXT);
  });

  it("flips the least-confident cell when erasures alone cannot repair the block", () => {
    const code = makeCode();
    const symbols = code.symbols.slice();
    const corrupted = symbols.slice();
    const alternatives = symbols.slice();
    // A uniform, healthy confidence leaves nothing below the erasure cut, so
    // only the retry stage can repair these 16 unknown errors.
    const margins = new Float32Array(symbols.length).fill(100);
    const positions = Array.from({ length: 16 }, (_, k) => 40 + k * 10);
    for (const pos of positions) corrupted[pos] = (corrupted[pos] + 5) & 0x0f;
    margins[positions[0]] = 30;
    margins[positions[1]] = 35;

    expect(decodeLattice(corrupted, 4, code.rows, code.cols).ok).toBe(false);
    const decoded = decodeLattice(corrupted, 4, code.rows, code.cols, { alternatives, margins });
    expect(decoded.ok).toBe(true);
    if (decoded.ok) expect(decoded.result.text).toBe(TEXT);
  });
});

describe("Reliability profiles", () => {
  it("orders payload from scan-first to capacity-first", () => {
    const capacity = (id: string): number => {
      const profile = SYMBOL_PROFILES.find((item) => item.id === id);
      if (!profile) throw new Error(`missing profile ${id}`);
      const bits = bitsForColours(profile.values.colours) + (profile.values.dualChannel ? 1 : 0);
      const cells = squareTotalCells(18, 36, "rect", Boolean(profile.values.interstitial));
      return latticeCapacity(18, 36, bits, profile.values.ecLevel, cells);
    };
    expect(capacity("reliable")).toBeLessThan(capacity("balanced"));
    expect(capacity("balanced")).toBeLessThan(capacity("maximum"));
  });
});
