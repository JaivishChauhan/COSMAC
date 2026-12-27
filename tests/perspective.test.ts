import { Resvg } from "@resvg/resvg-js";
import { describe, expect, it } from "vitest";
import { encodeSquareBarcode, renderSquareBarcodeSvg } from "@/core/shared/square";
import { encodeHexBarcode, renderHexBarcodeSvg } from "@/core/shared/hex";
import { encodeTriangleBarcode, renderTriangleBarcodeSvg } from "@/core/shared/triangle";
import { decodeLatticeFrame } from "@/core/decoder/scan";

interface Frame {
  readonly rgba: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}
interface Point {
  readonly x: number;
  readonly y: number;
}

function raster(svg: string, size = 900): Frame {
  const rendered = new Resvg(svg, { background: "#ffffff", fitTo: { mode: "width", value: size } }).render();
  return { rgba: new Uint8ClampedArray(rendered.pixels), width: rendered.width, height: rendered.height };
}

function unitSquareToQuad(q: readonly Point[]): number[] {
  const [p0, p1, p2, p3] = q;
  const dx1 = p1.x - p2.x;
  const dx2 = p3.x - p2.x;
  const dx3 = p0.x - p1.x + p2.x - p3.x;
  const dy1 = p1.y - p2.y;
  const dy2 = p3.y - p2.y;
  const dy3 = p0.y - p1.y + p2.y - p3.y;
  const det = dx1 * dy2 - dx2 * dy1;
  let g = 0;
  let h = 0;
  if (Math.abs(dx3) > 1e-9 || Math.abs(dy3) > 1e-9) {
    g = (dx3 * dy2 - dx2 * dy3) / det;
    h = (dx1 * dy3 - dx3 * dy1) / det;
  }
  return [p1.x - p0.x + g * p1.x, p3.x - p0.x + h * p3.x, p0.x, p1.y - p0.y + g * p1.y, p3.y - p0.y + h * p3.y, p0.y, g, h];
}

function invert3(m: readonly number[]): number[] | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (Math.abs(det) < 1e-12) return null;
  const s = 1 / det;
  return [
    (e * i - f * h) * s,
    (c * h - b * i) * s,
    (b * f - c * e) * s,
    (f * g - d * i) * s,
    (a * i - c * g) * s,
    (c * d - a * f) * s,
    (d * h - e * g) * s,
    (b * g - a * h) * s,
    (a * e - b * d) * s,
  ];
}

/** True projective keystone: the top edge shrinks by cos(angle), verticals converge. */
function projectiveWarp(c: Frame, degrees: number): Frame {
  const k = 1 - Math.cos((degrees * Math.PI) / 180);
  const { width, height } = c;
  const topInset = (width * k) / 2;
  const destQuad: Point[] = [
    { x: topInset, y: 0 },
    { x: width - topInset, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
  ];
  const matrix = unitSquareToQuad(destQuad);
  const inverse = invert3([matrix[0], matrix[1], matrix[2], matrix[3], matrix[4], matrix[5], matrix[6], matrix[7], 1]);
  if (!inverse) throw new Error("singular");
  const out = new Uint8ClampedArray(c.rgba.length);
  for (let i = 0; i < out.length; i += 4) {
    out[i] = 255;
    out[i + 1] = 255;
    out[i + 2] = 255;
    out[i + 3] = 255;
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const den = inverse[6] * x + inverse[7] * y + inverse[8];
      const u = (inverse[0] * x + inverse[1] * y + inverse[2]) / den;
      const v = (inverse[3] * x + inverse[4] * y + inverse[5]) / den;
      const sx = u * (width - 1);
      const sy = v * (height - 1);
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      if (x0 < 0 || y0 < 0 || x0 >= width - 1 || y0 >= height - 1) continue;
      const fx = sx - x0;
      const fy = sy - y0;
      const dst = (y * width + x) * 4;
      for (let channel = 0; channel < 3; channel++) {
        const i00 = (y0 * width + x0) * 4 + channel;
        const i10 = i00 + 4;
        const i01 = i00 + width * 4;
        const i11 = i01 + 4;
        const p00 = c.rgba[i00];
        const p10 = c.rgba[i10];
        const p01 = c.rgba[i01];
        const p11 = c.rgba[i11];
        out[dst + channel] = p00 + (p10 - p00) * fx + (p01 - p00) * fy + (p00 - p10 - p01 + p11) * fx * fy;
      }
    }
  }
  return { rgba: out, width, height };
}

const SYMBOLS = {
  "square-2": renderSquareBarcodeSvg(encodeSquareBarcode("COSMAC", { colours: 2, ecLevel: "M", field: "rect" }), { pixelSize: 900 }),
  "hex-2": renderHexBarcodeSvg(encodeHexBarcode("COSMAC", { colours: 2, ecLevel: "M", field: "rect" }), { pixelSize: 900 }),
  "tri-2": renderTriangleBarcodeSvg(encodeTriangleBarcode("COSMAC", { colours: 2, ecLevel: "M", field: "rect" }), { pixelSize: 900 }),
} as const;

describe("projective keystone", () => {
  for (const [name, svg] of Object.entries(SYMBOLS)) {
    for (const degrees of [15, 30, 40] as const) {
      it(`decodes ${name} at ${degrees} degrees`, { timeout: 180000 }, () => {
        const warped = projectiveWarp(raster(svg), degrees);
        const hit = decodeLatticeFrame(warped.rgba, warped.width, warped.height);
        expect(hit?.text).toBe("COSMAC");
      });
    }
  }
});
