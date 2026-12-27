import { describe, expect, it } from "vitest";
import {
  embedPaletteInPng,
  embedPaletteInSvg,
  extractPaletteFromPng,
  extractPaletteFromSvg,
} from "@/core/shared/palette-meta";

const MINIMAL_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  // IHDR (13 bytes data)
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89,
  // IEND (0 bytes data)
  0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44,
  0xae, 0x42, 0x60, 0x82,
]);

describe("portable palette metadata", () => {
  it("round-trips custom palettes inside SVG attributes", () => {
    const pal = ["#111111", "#00b84d", "#eb47b8", "#ffd600"];
    const svg = embedPaletteInSvg('<svg xmlns="http://www.w3.org/2000/svg"></svg>', pal);
    expect(extractPaletteFromSvg(svg)).toEqual([
      "#111111",
      "#00B84D",
      "#EB47B8",
      "#FFD600",
    ]);
  });

  it("round-trips custom palettes inside PNG tEXt chunks before IEND", () => {
    const pal = ["#111111", "#00aeef", "#ec008c", "#ffed00", "#e60012", "#009a44", "#2e3192", "#f58220"];
    const tagged = embedPaletteInPng(MINIMAL_PNG, pal);
    expect(tagged.length).toBeGreaterThan(MINIMAL_PNG.length);
    // IEND stays the final 12 bytes.
    expect(Array.from(tagged.subarray(tagged.length - 8, tagged.length - 4))).toEqual([
      0x49, 0x45, 0x4e, 0x44,
    ]);
    expect(extractPaletteFromPng(tagged)).toEqual(pal.map((c) => c.toUpperCase()));
  });

  it("rejects invalid palette sizes, duplicate colours, and truncated PNGs", () => {
    expect(embedPaletteInSvg('<svg xmlns="http://www.w3.org/2000/svg"></svg>', ["#111111", "#222222", "#333333"])).not.toContain("data-cosmac-palette");
    expect(embedPaletteInPng(MINIMAL_PNG, ["#111111", "#111111"])).toBe(MINIMAL_PNG);
    expect(extractPaletteFromPng(new Uint8Array([1, 2, 3]))).toBeUndefined();
    expect(extractPaletteFromSvg('<svg data-cosmac-palette="#111111,bad"></svg>')).toBeUndefined();
  });
});
