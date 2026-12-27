import { Resvg } from "@resvg/resvg-js";
import { describe, expect, it } from "vitest";
import {
  encodeTriangleBarcode,
  renderTriangleBarcodeSvg,
} from "@/core/shared/triangle";
import {
  encodeHexBarcode,
  renderHexBarcodeSvg,
} from "@/core/shared/hex";
import {
  encodeSquareBarcode,
  renderSquareBarcodeSvg,
} from "@/core/shared/square";
import { decodeLatticeFrame } from "@/core/decoder/scan";
import { shapedSquareGridFor } from "@/features/studio/cosmac";

function renderToRgba(svg: string) {
  const resvg = new Resvg(svg, { fitTo: { mode: "width", value: 1200 } });
  const png = resvg.render();
  return {
    rgba: new Uint8ClampedArray(png.pixels),
    width: png.width,
    height: png.height,
  };
}

describe("custom rows/cols grids", () => {
  it("encodes and decodes custom hex 24x24", { timeout: 15000 }, () => {
    const text = "https://cosmac.dev/custom-hex";
    const code = encodeHexBarcode(text, { rows: 24, cols: 24, colours: 8, ecLevel: "M" });
    expect(code.version).toBe(0);
    expect(code.rows).toBe(24);
    expect(code.cols).toBe(24);

    const frame = renderToRgba(renderHexBarcodeSvg(code));
    const hit = decodeLatticeFrame(frame.rgba, frame.width, frame.height);
    expect(hit?.text).toBe(text);
    expect(hit?.cells).toBe("hex");
  });

  it("encodes and decodes custom square 24x24 and 26x26", () => {
    const text = "https://cosmac.dev/custom-square";
    for (const n of [24, 26]) {
      const code = encodeSquareBarcode(text, { rows: n, cols: n, colours: 8, ecLevel: "M" });
      expect(code.version).toBe(0);
      expect(code.rows).toBe(n);
      expect(code.cols).toBe(n);

      const frame = renderToRgba(renderSquareBarcodeSvg(code));
      const hit = decodeLatticeFrame(frame.rgba, frame.width, frame.height);
      expect(hit?.text).toBe(text);
      expect(hit?.cells).toBe("square");
    }
  });

  it("encodes and decodes custom triangle 16x40", () => {
    const text = "https://cosmac.dev/custom-tri";
    const code = encodeTriangleBarcode(text, { rows: 16, cols: 40, colours: 8, ecLevel: "M" });
    expect(code.version).toBe(0);
    expect(code.rows).toBe(16);
    expect(code.cols).toBe(40);

    const frame = renderToRgba(renderTriangleBarcodeSvg(code));
    const hit = decodeLatticeFrame(frame.rgba, frame.width, frame.height);
    expect(hit?.text).toBe(text);
    expect(hit?.cells).toBe("triangle");
  });

  it("rejects partial, out-of-bounds, odd triangle cols, and undersized grids", () => {
    expect(() => encodeHexBarcode("hi", { rows: 20 })).toThrow(RangeError);
    expect(() => encodeHexBarcode("hi", { rows: 1, cols: 20 })).toThrow(RangeError);
    expect(() => encodeSquareBarcode("hi", { rows: 20, cols: 129 })).toThrow(RangeError);
    expect(() => encodeTriangleBarcode("hi", { rows: 65, cols: 40 })).toThrow(RangeError);
    expect(() => encodeTriangleBarcode("hi", { rows: 16, cols: 41 })).toThrow(RangeError);
    expect(() => encodeHexBarcode("x".repeat(200), { rows: 8, cols: 8, colours: 2 })).toThrow(
      RangeError,
    );
  });

  it("keeps circle v2 physically square and decodable via shapedVersionGrid", () => {
    const text = "https://cosmac.dev/circle-v2";
    const hexCode = encodeHexBarcode(text, {
      rows: 23,
      cols: 20,
      field: "circle",
      colours: 8,
      ecLevel: "M",
    });
    const hexFrame = renderToRgba(renderHexBarcodeSvg(hexCode));
    expect(decodeLatticeFrame(hexFrame.rgba, hexFrame.width, hexFrame.height)?.text).toBe(text);

    const sqCode = encodeSquareBarcode(text, {
      rows: 22,
      cols: 22,
      field: "circle",
      colours: 8,
      ecLevel: "M",
    });
    const sqFrame = renderToRgba(renderSquareBarcodeSvg(sqCode));
    expect(decodeLatticeFrame(sqFrame.rgba, sqFrame.width, sqFrame.height)?.text).toBe(text);
  });

  it("ignores perimeter data blobs when detecting 12-arc circle contours", { timeout: 20000 }, () => {
    const text = "https://cosmac.dev/circle-v2";
    const sq26Code = encodeSquareBarcode(text, {
      rows: 26,
      cols: 26,
      field: "circle",
      colours: 8,
      ecLevel: "M",
    });
    const sq26Frame = renderToRgba(renderSquareBarcodeSvg(sq26Code));
    expect(decodeLatticeFrame(sq26Frame.rgba, sq26Frame.width, sq26Frame.height)?.text).toBe(text);

    const hex2420Code = encodeHexBarcode(text, {
      rows: 24,
      cols: 20,
      field: "circle",
      colours: 8,
      ecLevel: "M",
    });
    const hex2420Frame = renderToRgba(renderHexBarcodeSvg(hex2420Code));
    expect(decodeLatticeFrame(hex2420Frame.rgba, hex2420Frame.width, hex2420Frame.height)?.text).toBe(
      text,
    );
  });

  it("maps logical shape size to physically balanced 1:1 grids for non-rect shapes", () => {
    expect(shapedSquareGridFor("square", 24)).toEqual({ rows: 24, cols: 24 });
    expect(shapedSquareGridFor("hex", 20)).toEqual({ rows: 23, cols: 20 });
    expect(shapedSquareGridFor("hex", 26)).toEqual({ rows: 30, cols: 26 });
    expect(shapedSquareGridFor("triangle", 18)).toEqual({ rows: 18, cols: 30 });
    expect(shapedSquareGridFor("triangle", 23).cols % 2).toBe(0);
    for (const size of [10, 16, 24, 32, 40, 64, 76]) {
      const { rows, cols } = shapedSquareGridFor("triangle", size);
      const gridW = ((cols + 1) * 24) / 2;
      const gridH = rows * 20;
      expect(Math.abs(gridW - gridH) / gridH, `triangle size=${size} (${rows}x${cols})`).toBeLessThan(0.05);
    }
  });

  it("composites transparent RGBA backgrounds onto white before decoding", () => {
    const text = "https://cosmac.dev/alpha-bg";
    const code = encodeHexBarcode(text, { rows: 20, cols: 20, colours: 8, ecLevel: "M" });
    const frame = renderToRgba(renderHexBarcodeSvg(code));
    // Turn white background pixels into transparent black (0,0,0,0) as a PNG decoder can emit.
    const alphaRgba = new Uint8ClampedArray(frame.rgba);
    for (let i = 0; i < alphaRgba.length; i += 4) {
      if (alphaRgba[i] > 250 && alphaRgba[i + 1] > 250 && alphaRgba[i + 2] > 250) {
        alphaRgba[i] = 0;
        alphaRgba[i + 1] = 0;
        alphaRgba[i + 2] = 0;
        alphaRgba[i + 3] = 0;
      }
    }
    expect(decodeLatticeFrame(alphaRgba, frame.width, frame.height)?.text).toBe(text);
  });
});
