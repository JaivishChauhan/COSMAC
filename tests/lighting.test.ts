import { Resvg } from "@resvg/resvg-js";
import { describe, expect, it } from "vitest";
import { encodeTriangleBarcode, renderTriangleBarcodeSvg } from "@/core/shared/triangle";
import { encodeHexBarcode, renderHexBarcodeSvg } from "@/core/shared/hex";
import { decodeLatticeFrame } from "@/core/decoder/scan";
import { encodeSquareBarcode, renderSquareBarcodeSvg } from "@/core/shared/square";

const TEXT = "LIGHT-EFFECTS";

interface Frame {
  readonly rgba: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

type Map3 = (r: number, g: number, b: number) => [number, number, number];

function raster(svg: string, width = 900): Frame {
  const rendered = new Resvg(svg, {
    background: "#ffffff",
    fitTo: { mode: "width", value: width },
  }).render();
  return { rgba: new Uint8ClampedArray(rendered.pixels), width: rendered.width, height: rendered.height };
}

function transform(frame: Frame, map: Map3): Frame {
  const out = new Uint8ClampedArray(frame.rgba.length);
  for (let i = 0; i < frame.rgba.length; i += 4) {
    const [r, g, b] = map(frame.rgba[i], frame.rgba[i + 1], frame.rgba[i + 2]);
    out[i] = r;
    out[i + 1] = g;
    out[i + 2] = b;
    out[i + 3] = frame.rgba[i + 3];
  }
  return { rgba: out, width: frame.width, height: frame.height };
}

const clamp = (v: number) => Math.min(255, Math.max(0, v));
const perChannel = (fn: (v: number) => number): Map3 => (r, g, b) => [
  clamp(fn(r)),
  clamp(fn(g)),
  clamp(fn(b)),
];
const luma = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;

function decode(frame: Frame) {
  return decodeLatticeFrame(frame.rgba, frame.width, frame.height);
}

type Cells = "square" | "hex" | "triangle";
type Colours = 2 | 4 | 8 | 16;

const cache = new Map<string, Frame>();

function frameFor(cells: Cells, colours: Colours): Frame {
  const key = `${cells}-${colours}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const options = { colours, ecLevel: "M" as const };
  const frame =
    cells === "square"
      ? raster(renderSquareBarcodeSvg(encodeSquareBarcode(TEXT, options), { pixelSize: 900 }))
      : cells === "hex"
        ? raster(renderHexBarcodeSvg(encodeHexBarcode(TEXT, options), { pixelSize: 900 }))
        : raster(renderTriangleBarcodeSvg(encodeTriangleBarcode(TEXT, options), { pixelSize: 900 }));
  cache.set(key, frame);
  return frame;
}

function grey(frame: Frame, weights: readonly [number, number, number]): Frame {
  return transform(frame, (r, g, b) => {
    const y = clamp(weights[0] * r + weights[1] * g + weights[2] * b);
    return [y, y, y];
  });
}

const REC601 = [0.299, 0.587, 0.114] as const;
const REC709 = [0.2126, 0.7152, 0.0722] as const;

function expectGrey(cells: Cells, colours: Colours, weights: readonly [number, number, number]) {
  const hit = decode(grey(frameFor(cells, colours), weights));
  expect(hit, `${cells} ${colours} colours`).toMatchObject({ text: TEXT, cells, colours });
}

describe("photo-editor light and colour adjustments", () => {
  it("decodes every geometry after highlight clipping", { timeout: 30000 }, () => {
    for (const cells of ["square", "hex", "triangle"] as const) {
      const clipped = transform(frameFor(cells, 8), perChannel((v) => v * 1.6));
      expect(decode(clipped), cells).toMatchObject({ text: TEXT, cells, colours: 8 });
    }
  });

  it("decodes a dim triangular field", { timeout: 30000 }, () => {
    const dim = transform(frameFor("triangle", 8), perChannel((v) => v - 40));
    expect(decode(dim)).toMatchObject({ text: TEXT, cells: "triangle" });
  });

  it("decodes a shadowed triangular field", { timeout: 30000 }, () => {
    const shadowed = transform(frameFor("triangle", 8), perChannel((v) => v - 0.35 * v * (1 - v / 255)));
    expect(decode(shadowed)).toMatchObject({ text: TEXT, cells: "triangle" });
  });

  it("keeps a saturated symbol decodable when its colours are boosted", { timeout: 30000 }, () => {
    const vivid = transform(frameFor("hex", 8), (r, g, b) => {
      const y = luma(r, g, b);
      return [clamp(y + (r - y) * 1.6), clamp(y + (g - y) * 1.6), clamp(y + (b - y) * 1.6)];
    });
    expect(decode(vivid)).toMatchObject({ text: TEXT, cells: "hex" });
  });

  it("recovers desaturated 2- and 4-colour symbols", { timeout: 60000 }, () => {
    expectGrey("square", 2, REC601);
    expectGrey("hex", 4, REC601);
    expectGrey("triangle", 4, REC601);
  });

  it("recovers desaturated 8-colour symbols made with Rec.709 weights", { timeout: 60000 }, () => {
    for (const cells of ["square", "hex", "triangle"] as const) expectGrey(cells, 8, REC709);
  });

  it("recovers most desaturated 16-colour symbols", { timeout: 60000 }, () => {
    expectGrey("triangle", 16, REC709);
    expectGrey("square", 16, REC709);
    expectGrey("hex", 16, REC709);
  });

  it("recovers desaturated 4-colour symbols made with HSL lightness", { timeout: 30000 }, () => {
    const hsl = transform(frameFor("square", 4), (r, g, b) => {
      const y = (Math.max(r, g, b) + Math.min(r, g, b)) / 2;
      return [y, y, y];
    });
    expect(decode(hsl)).toMatchObject({ text: TEXT, cells: "square", colours: 4 });
  });
});
