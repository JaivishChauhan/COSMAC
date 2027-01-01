import { describe, expect, it } from "vitest";
import { Resvg } from "@resvg/resvg-js";
import { resolveSampleScale } from "@/core/shared/lattice";
import { decodeLatticeFrame } from "@/core/decoder/scan";
import { ALL_DECODER_PALETTES, encodeSymbol, type SymbolConfig } from "@/features/studio/cosmac";

function rasterize(svg: string, width = 1000) {
  const rendered = new Resvg(svg, { fitTo: { mode: "width", value: width } }).render();
  return {
    rgba: new Uint8ClampedArray(rendered.pixels),
    width: rendered.width,
    height: rendered.height,
  };
}

function invertRgba(src: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src.length);
  for (let i = 0; i < src.length; i += 4) {
    out[i] = 255 - src[i];
    out[i + 1] = 255 - src[i + 1];
    out[i + 2] = 255 - src[i + 2];
    out[i + 3] = src[i + 3];
  }
  return out;
}

const BASE_CONFIG: SymbolConfig = {
  text: "https://cosmac.codes/test",
  colours: 4,
  ecLevel: "M",
  pattern: "hex",
  cells: "hex",
  field: "rect",
  palettePreset: "classic",
  background: "#FFFFFF",
  finderColor: "#000000",
  cellStyle: "sharp",
  cellGap: 0,
  cellRadius: 0,
  finderShape: "square",
  logo: "",
  cellScale: 1,
  autoCellScale: false,
  dualChannel: false,
};

const ROYGBIV_8 = [
  "#FF0000", "#FF7F00", "#FFFF00", "#00FF00",
  "#0000FF", "#4B0082", "#8F00FF", "#FFFFFF",
];

const NBS_ISCC_16 = [
  "#FFB300", "#803E75", "#FF6800", "#A6BDD7",
  "#C10020", "#CEA262", "#817066", "#007D34",
  "#F6768E", "#00538A", "#FF7A5C", "#53377A",
  "#FF8E00", "#B32851", "#F4C800", "#7F180D",
];

const PANTONE_8 = [
  "#B565A7", "#955251", "#88B04B", "#F7CAC9",
  "#92A8D1", "#034F84", "#DD4124", "#D65076",
];

describe("resolveSampleScale", () => {
  it("normalizes linearly for well-separated dark ink on light plate", () => {
    const scale = resolveSampleScale({ r: 10, g: 10, b: 10 }, { r: 245, g: 245, b: 245 });
    expect(scale.black).toEqual({ r: 10, g: 10, b: 10 });
    expect(scale.invSpanR).toBeCloseTo(255 / 235, 5);
    expect(scale.invSpanG).toBeCloseTo(255 / 235, 5);
    expect(scale.invSpanB).toBeCloseTo(255 / 235, 5);
  });

  it("falls back to identity for inverted themes", () => {
    const scale = resolveSampleScale({ r: 255, g: 255, b: 255 }, { r: 0, g: 0, b: 0 });
    expect(scale).toEqual({ black: { r: 0, g: 0, b: 0 }, invSpanR: 1, invSpanG: 1, invSpanB: 1 });
  });

  it("falls back to identity when a chromatic finder collapses a channel span", () => {
    const scale = resolveSampleScale({ r: 255, g: 0, b: 0 }, { r: 255, g: 255, b: 255 });
    expect(scale).toEqual({ black: { r: 0, g: 0, b: 0 }, invSpanR: 1, invSpanG: 1, invSpanB: 1 });
  });
});

describe("inverted theme and 24-bit / ROYGBIV / NBS-ISCC / Pantone decoding", () => {
  it.each([
    { label: "hex 4c classic inverted #000/#FFF", cfg: { colours: 4 as const, background: "#000000", finderColor: "#FFFFFF" } },
    { label: "hex 8c neon inverted #0A0A12/#F8FAFC", cfg: { colours: 8 as const, palettePreset: "neon" as const, background: "#0A0A12", finderColor: "#F8FAFC" } },
    { label: "square 4c classic inverted #000/#FFF", cfg: { colours: 4 as const, pattern: "square" as const, cells: "square" as const, background: "#000000", finderColor: "#FFFFFF" } },
    { label: "triangle 4c classic inverted #000/#FFF", cfg: { colours: 4 as const, pattern: "triangle" as const, cells: "triangle" as const, background: "#000000", finderColor: "#FFFFFF" } },
    { label: "hex 8c ROYGBIV inverted #111/#EEE", cfg: { colours: 8 as const, customPalette: ROYGBIV_8, background: "#111111", finderColor: "#EEEEEE" } },
    { label: "hex 16c NBS-ISCC inverted #0D0D0D/#F5F5F5", cfg: { colours: 16 as const, customPalette: NBS_ISCC_16, background: "#0D0D0D", finderColor: "#F5F5F5" } },
  ])("decodes $label", ({ cfg }) => {
    const config: SymbolConfig = { ...BASE_CONFIG, ...cfg };
    const res = encodeSymbol(config);
    const frame = rasterize(res.svg, 1000);
    const hit = decodeLatticeFrame(frame.rgba, frame.width, frame.height, {
      rotations: false,
      fallbackPalettes: ALL_DECODER_PALETTES,
    });
    expect(hit?.text).toBe(config.text);
  }, 25_000);

  it("decodes full-frame pixel-inverted symbols", () => {
    const config: SymbolConfig = { ...BASE_CONFIG, colours: 4 };
    const res = encodeSymbol(config);
    const frame = rasterize(res.svg, 1000);
    const hit = decodeLatticeFrame(invertRgba(frame.rgba), frame.width, frame.height, {
      rotations: false,
      fallbackPalettes: ALL_DECODER_PALETTES,
    });
    expect(hit?.text).toBe(config.text);
  });

  it.each([
    { label: "near-same grays", colours: 4 as const, customPalette: ["#202020", "#2A2A2A", "#343434", "#3E3E3E"] },
    { label: "near-same reds", colours: 4 as const, customPalette: ["#C00000", "#D01010", "#E02020", "#F03030"] },
    { label: "near-same whites", colours: 4 as const, customPalette: ["#FFFFFF", "#FEFEFE", "#FDFDFD", "#FCFCFC"] },
    { label: "very dark", colours: 4 as const, customPalette: ["#050510", "#100520", "#052010", "#201005"] },
    { label: "very bright", colours: 4 as const, customPalette: ["#F0E0E0", "#E0F0E0", "#E0E0F0", "#F0F0D0"] },
    { label: "far chromatic no black/white", colours: 4 as const, customPalette: ["#1E88E5", "#43A047", "#FDD835", "#E53935"] },
    { label: "chromatic red finder on white", colours: 4 as const, customPalette: ["#1E88E5", "#43A047", "#FDD835", "#E53935"], finderColor: "#FF0000" },
    { label: "ROYGBIV 8c", colours: 8 as const, customPalette: ROYGBIV_8 },
    { label: "NBS-ISCC 16c", colours: 16 as const, customPalette: NBS_ISCC_16 },
    { label: "Pantone-style 8c", colours: 8 as const, customPalette: PANTONE_8 },
  ])("self-calibrates and decodes 24-bit RGB palette: $label", ({ label: _label, ...cfg }) => {
    const config: SymbolConfig = { ...BASE_CONFIG, ...cfg };
    const res = encodeSymbol(config);
    const frame = rasterize(res.svg, 1000);
    const hit = decodeLatticeFrame(frame.rgba, frame.width, frame.height, {
      rotations: false,
      fallbackPalettes: ALL_DECODER_PALETTES,
    });
    expect(hit?.text).toBe(config.text);
  });
});

describe("dual-channel on non-rect frame shapes", () => {
  it.each([
    { label: "hex 2c dual triangle (field=3) black+red", pattern: "hex" as const, field: 3, customPalette: ["#000000", "#D90429"] },
    { label: "hex 2c dual square (field=4) black+red", pattern: "hex" as const, field: 4, customPalette: ["#000000", "#D90429"] },
    { label: "hex 2c dual pentagon (field=5) black+red", pattern: "hex" as const, field: 5, customPalette: ["#000000", "#D90429"] },
    { label: "hex 2c dual hexagon (field=6) black+red", pattern: "hex" as const, field: 6, customPalette: ["#000000", "#D90429"] },
    { label: "hex 2c dual circle black+red", pattern: "hex" as const, field: "circle" as const, customPalette: ["#000000", "#D90429"] },
    { label: "square 2c dual square (field=4) black+red", pattern: "square" as const, field: 4, customPalette: ["#000000", "#D90429"] },
    { label: "square 2c dual hexagon (field=6) black+red", pattern: "square" as const, field: 6, customPalette: ["#000000", "#D90429"] },
  ])("decodes $label", ({ pattern, field, customPalette }) => {
    const config: SymbolConfig = {
      ...BASE_CONFIG,
      text: "cosmac.codes",
      colours: 2,
      ecLevel: "H",
      dualChannel: true,
      pattern,
      cells: pattern,
      field,
      customPalette,
    };
    const res = encodeSymbol(config);
    const frame = rasterize(res.svg, 1000);
    const hit = decodeLatticeFrame(frame.rgba, frame.width, frame.height, {
      rotations: false,
      palette: customPalette,
      fallbackPalettes: ALL_DECODER_PALETTES,
    });
    expect(hit?.text).toBe("cosmac.codes");
  }, 15_000);
});
