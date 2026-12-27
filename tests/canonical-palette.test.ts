import { describe, expect, it } from "vitest";
import { Resvg } from "@resvg/resvg-js";
import {
  clusterPaletteVariants,
  sortPaletteHexCanonical,
} from "@/core/shared/canonical-palette";
import {
  encodeHexBarcode,
  renderHexBarcodeSvg,
} from "@/core/shared/hex";
import {
  getLatticePalette,
  headerMatchesAnyCandidate,
  headerMatchesAnyDualCandidate,
  withBlindPaletteFallback,
  withFrameCache,
} from "@/core/shared/lattice";
import { decodeLatticeFrame } from "@/core/decoder/scan";

function rasterizeSvg(svg: string, width = 900): { rgba: Uint8ClampedArray; width: number; height: number } {
  const rendered = new Resvg(svg, { fitTo: { mode: "width", value: width } }).render();
  return {
    rgba: new Uint8ClampedArray(rendered.pixels),
    width: rendered.width,
    height: rendered.height,
  };
}

describe("canonical palette ordering & blind recovery", () => {
  it("keeps noisy greys and near-red hues stable and expands 3-digit hex", () => {
    expect(sortPaletteHexCanonical(["#f00", "#808080", "#807f80", "#ff0001"])).toEqual(
      sortPaletteHexCanonical(["#FF0000", "#808080", "#807F80", "#FF0001"]),
    );
    const greyAndNoise = sortPaletteHexCanonical(["#807F80", "#808080"]);
    // Both have delta < 0.06 so both stay achromatic and preserve relative luma ordering.
    expect(greyAndNoise).toEqual(["#807F80", "#808080"]);

    const redAndNoise = sortPaletteHexCanonical(["#FF0000", "#FF0001"]);
    // Pure red (0 deg) and blue-noise red (359.7 deg) rotate smoothly to 15.0 and 14.7 deg.
    expect(redAndNoise).toEqual(["#FF0001", "#FF0000"]);
  });

  it("enforces canonical sort inside getLatticePalette for custom palettes", () => {
    const unsorted = ["#E040FB", "#252525", "#808080", "#FF0000"];
    expect(getLatticePalette(4, "classic", unsorted)).toEqual(
      sortPaletteHexCanonical(unsorted),
    );
  });

  it("prevents headerMatchesAnyCandidate from short-circuiting during blind fallback", () => {
    const dummySamples = new Float32Array(128 * 3);
    const dummyLumas = new Float32Array(128);
    const rgba = new Uint8ClampedArray(16 * 16 * 4);
    rgba.fill(255);

    const result = withFrameCache(
      rgba,
      () =>
        withBlindPaletteFallback(() => ({
          plain: headerMatchesAnyCandidate(dummySamples, 16, 16),
          dual: headerMatchesAnyDualCandidate(dummySamples, dummyLumas, 16, 16),
        })),
      false,
    );
    expect(result).toEqual({ plain: true, dual: true });
  });

  it("rejects outlier-only tiny clusters in clusterPaletteVariants", () => {
    // 200 samples of colour A, 1 sample of outlier B -> k=2 must reject.
    const samples = new Float32Array(201 * 3);
    for (let i = 0; i < 200; i++) {
      samples[i * 3] = 20;
      samples[i * 3 + 1] = 20;
      samples[i * 3 + 2] = 20;
    }
    samples[200 * 3] = 250;
    samples[200 * 3 + 1] = 10;
    samples[200 * 3 + 2] = 10;
    expect(clusterPaletteVariants(samples, 2)).toEqual([]);
  });

  it("blind-decodes unsorted 4-colour custom palette with grey, red, and non-black swatch", () => {
    const customPalette = ["#E6194B", "#252525", "#808080", "#4363D8"];
    const code = encodeHexBarcode("cosmac.codes", {
      colours: 4,
      ecLevel: "M",
      customPalette,
    });
    const svg = renderHexBarcodeSvg(code, { pixelSize: 900, cellScale: 1 });
    const frame = rasterizeSvg(svg, 900);
    // Decode WITHOUT passing palette, simulating a stripped JPG/screenshot.
    const hit = decodeLatticeFrame(frame.rgba, frame.width, frame.height, {
      rotations: false,
      fallbackPalettes: [["#000000", "#FFFFFF", "#00AEEF", "#EC008C"]],
    });
    expect(hit?.text).toBe("cosmac.codes");
  });

  it("blind-decodes unsorted 16-colour custom palette without stalling", () => {
    const customPalette = [
      "#1A1A1A", "#E6194B", "#3CB44B", "#FFE119",
      "#4363D8", "#F58231", "#911EB4", "#46F0F0",
      "#F032E6", "#BCF60C", "#FABEBE", "#008080",
      "#E6BEFF", "#9A6324", "#800000", "#808080",
    ];
    const code = encodeHexBarcode("cosmac.codes/test-16-colours", {
      colours: 16,
      ecLevel: "M",
      customPalette,
    });
    const svg = renderHexBarcodeSvg(code, { pixelSize: 1000, cellScale: 1 });
    const frame = rasterizeSvg(svg, 1000);
    const hit = decodeLatticeFrame(frame.rgba, frame.width, frame.height, {
      rotations: false,
      fallbackPalettes: [["#000000", "#FFFFFF", "#00AEEF", "#EC008C", "#E60012", "#009A44", "#2E3192", "#F58220", "#808080", "#8E44AD", "#16A085", "#D35400", "#C0392B", "#27AE60", "#2980B9", "#F39C12"]],
    });
    expect(hit?.text).toBe("cosmac.codes/test-16-colours");
  });
});
