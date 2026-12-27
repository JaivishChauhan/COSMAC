import { describe, expect, it } from "vitest";
import { Resvg } from "@resvg/resvg-js";
import { encodeHexBarcode, renderHexBarcodeSvg } from "@/core/shared/hex";
import { encodeSquareBarcode, renderSquareBarcodeSvg } from "@/core/shared/square";
import { encodeTriangleBarcode, renderTriangleBarcodeSvg } from "@/core/shared/triangle";
import { decodeLatticeFrame } from "@/core/decoder/scan";

function rasterizeSvg(svg: string, width = 1000) {
  const rendered = new Resvg(svg, { fitTo: { mode: "width", value: width } }).render();
  return {
    rgba: new Uint8ClampedArray(rendered.pixels),
    width: rendered.width,
    height: rendered.height,
  };
}

describe("self-calibrating 0..K-1 in-grid palette reference cells", () => {
  it("decodes 4c hex custom palette with ZERO palette hint or fallbackPalettes", () => {
    const customPalette = ["#E6194B", "#252525", "#808080", "#4363D8"];
    const code = encodeHexBarcode("cosmac.codes", {
      colours: 4,
      ecLevel: "M",
      customPalette,
    });
    const svg = renderHexBarcodeSvg(code, { pixelSize: 1000, cellScale: 1 });
    const frame = rasterizeSvg(svg, 1000);
    const t0 = performance.now();
    const hit = decodeLatticeFrame(frame.rgba, frame.width, frame.height, { rotations: false });
    const ms = performance.now() - t0;
    console.log(`self-cal hex 4c: ${ms.toFixed(1)}ms`);
    expect(hit?.text).toBe("cosmac.codes");
    expect(hit?.colours).toBe(4);
  });

  it("decodes 16c hex custom palette with ZERO palette hint or fallbackPalettes", () => {
    const customPalette = [
      "#1A1A1A", "#E6194B", "#3CB44B", "#FFE119",
      "#4363D8", "#F58231", "#911EB4", "#46F0F0",
      "#F032E6", "#BCF60C", "#FABEBE", "#008080",
      "#E6BEFF", "#9A6324", "#800000", "#808080",
    ];
    const code = encodeHexBarcode("cosmac.codes/self-cal-16c", {
      colours: 16,
      ecLevel: "M",
      customPalette,
    });
    const svg = renderHexBarcodeSvg(code, { pixelSize: 1000, cellScale: 1 });
    const frame = rasterizeSvg(svg, 1000);
    const t0 = performance.now();
    const hit = decodeLatticeFrame(frame.rgba, frame.width, frame.height, { rotations: false });
    const ms = performance.now() - t0;
    console.log(`self-cal hex 16c: ${ms.toFixed(1)}ms`);
    expect(hit?.text).toBe("cosmac.codes/self-cal-16c");
    expect(hit?.colours).toBe(16);
  });

  it("decodes 8c square custom palette with ZERO palette hint", () => {
    const customPalette = [
      "#1F1F1F", "#D81B60", "#00897B", "#F9A825",
      "#3949AB", "#6D4C41", "#8E24AA", "#43A047",
    ];
    const code = encodeSquareBarcode("cosmac.codes/sq-8c", {
      colours: 8,
      ecLevel: "M",
      customPalette,
    });
    const svg = renderSquareBarcodeSvg(code, { pixelSize: 1000, cellScale: 1 });
    const frame = rasterizeSvg(svg, 1000);
    const t0 = performance.now();
    const hit = decodeLatticeFrame(frame.rgba, frame.width, frame.height, { rotations: false });
    const ms = performance.now() - t0;
    console.log(`self-cal square 8c: ${ms.toFixed(1)}ms`);
    expect(hit?.text).toBe("cosmac.codes/sq-8c");
    expect(hit?.colours).toBe(8);
  });

  it("decodes 16c triangle dual-channel custom palette with ZERO palette hint", () => {
    const customPalette = [
      "#1A1A1A", "#E6194B", "#3CB44B", "#FFE119",
      "#4363D8", "#F58231", "#911EB4", "#46F0F0",
      "#F032E6", "#BCF60C", "#FABEBE", "#008080",
      "#E6BEFF", "#9A6324", "#800000", "#808080",
    ];
    const code = encodeTriangleBarcode("cosmac.codes/tri-16c-dual", {
      colours: 16,
      ecLevel: "M",
      dualChannel: true,
      customPalette,
    });
    const svg = renderTriangleBarcodeSvg(code, { pixelSize: 1400, cellScale: 1 });
    const frame = rasterizeSvg(svg, 1400);
    const t0 = performance.now();
    const hit = decodeLatticeFrame(frame.rgba, frame.width, frame.height, { rotations: false });
    const ms = performance.now() - t0;
    console.log(`self-cal tri 16c dual (1400px): ${ms.toFixed(1)}ms`);
    expect(hit?.text).toBe("cosmac.codes/tri-16c-dual");
    expect(hit?.colours).toBe(16);
  });

  it("decodes 2c neon circle dot and cross without leaking black data cells into tick ring", () => {
    for (const cellShape of ["dot", "cross"] as const) {
      const code = encodeSquareBarcode("cosmac.codes", {
        colours: 2,
        ecLevel: "M",
        field: "circle",
        palettePreset: "neon",
      });
      const svg = renderSquareBarcodeSvg(code, { pixelSize: 1000, cellScale: 1, cellShape });
      const frame = rasterizeSvg(svg, 1000);
      const t0 = performance.now();
      const hit = decodeLatticeFrame(frame.rgba, frame.width, frame.height, {
        rotations: false,
        palette: code.palette,
      });
      console.log(`2c neon circle ${cellShape} (${code.rows}x${code.cols}): ${(performance.now() - t0).toFixed(1)}ms -> ${hit?.text}`);
      expect(hit?.text, `circle ${cellShape}`).toBe("cosmac.codes");
    }
  }, 15_000);
});
