import { Resvg } from "@resvg/resvg-js";
import { describe, expect, it } from "vitest";
import { decodeLatticeFrame } from "@/core/decoder/scan";
import { encodeHexBarcode, renderHexBarcodeSvg } from "@/core/shared/hex";
import { encodeSquareBarcode, renderSquareBarcodeSvg } from "@/core/shared/square";

const TEXT = "COLOUR-FRAME";
const FINDER_INKS = ["#000000", "#FFC21A", "#00E5FF", "#F72585"] as const;

function raster(svg: string, width = 900) {
  const rendered = new Resvg(svg, {
    background: "#ffffff",
    fitTo: { mode: "width", value: width },
  }).render();
  return {
    rgba: new Uint8ClampedArray(rendered.pixels),
    width: rendered.width,
    height: rendered.height,
  };
}

function decode(svg: string) {
  const frame = raster(svg);
  return decodeLatticeFrame(frame.rgba, frame.width, frame.height);
}

describe("finder and timing ink colour", () => {
  it("decodes rectangular symbols printed with any contrasting finder colour", { timeout: 120000 }, () => {
    for (const finderColor of FINDER_INKS) {
      const square = renderSquareBarcodeSvg(
        encodeSquareBarcode(TEXT, { colours: 8, ecLevel: "M", finderColor }),
        { pixelSize: 900, finderColor, background: "#ffffff" },
      );
      expect(decode(square), `square ${finderColor}`).toMatchObject({
        text: TEXT,
        cells: "square",
      });

      const hex = renderHexBarcodeSvg(
        encodeHexBarcode(TEXT, { colours: 8, ecLevel: "M", finderColor }),
        { pixelSize: 900, finderColor, background: "#ffffff" },
      );
      expect(decode(hex), `hex ${finderColor}`).toMatchObject({ text: TEXT, cells: "hex" });
    }
  });

  it("decodes shaped hex and octagon symbols printed with any contrasting finder colour", { timeout: 300000 }, () => {
    for (const finderColor of FINDER_INKS) {
      for (const field of [6, 8] as const) {
        const hex = renderHexBarcodeSvg(
          encodeHexBarcode(TEXT, { colours: 8, ecLevel: "M", field, finderColor }),
          { pixelSize: 900, finderColor, background: "#ffffff" },
        );
        expect(decode(hex), `hex field ${field} ${finderColor}`).toMatchObject({ text: TEXT, cells: "hex" });
      }
    }
  });

  it("decodes a symbol cropped to its ink bounds", { timeout: 30000 }, () => {
    const svg = renderSquareBarcodeSvg(encodeSquareBarcode(TEXT, { colours: 8, ecLevel: "M" }), {
      pixelSize: 900,
      background: "#ffffff",
    });
    const full = raster(svg);
    let minX = full.width;
    let minY = full.height;
    let maxX = 0;
    let maxY = 0;
    for (let y = 0; y < full.height; y++) {
      for (let x = 0; x < full.width; x++) {
        const i = (y * full.width + x) * 4;
        if (full.rgba[i] < 245 || full.rgba[i + 1] < 245 || full.rgba[i + 2] < 245) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }
    const width = maxX - minX + 1;
    const height = maxY - minY + 1;
    const cropped = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const src = ((y + minY) * full.width + (x + minX)) * 4;
        const dst = (y * width + x) * 4;
        cropped[dst] = full.rgba[src];
        cropped[dst + 1] = full.rgba[src + 1];
        cropped[dst + 2] = full.rgba[src + 2];
        cropped[dst + 3] = 255;
      }
    }
    expect(decodeLatticeFrame(cropped, width, height)).toMatchObject({ text: TEXT, cells: "square" });
  });
});
