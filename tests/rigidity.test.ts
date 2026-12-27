import { Resvg } from "@resvg/resvg-js";
import { describe, expect, it } from "vitest";
import {
  encodeTriangleBarcode,
  GAP_RATIO,
  isTriangleUp,
  renderTriangleBarcodeSvg,
  triangleFieldMask,
} from "@/core/shared/triangle";
import {
  encodeHexBarcode,
  hexFieldMask,
  renderHexBarcodeSvg,
} from "@/core/shared/hex";
import {
  bitsForColours,
  decodeLattice,
  PALETTE_RGB,
  type LatticeColours,
} from "@/core/shared/lattice";
import { decodeLatticeFrame } from "@/core/decoder/scan";
import {
  encodeSquareBarcode,
  renderSquareBarcodeSvg,
  squareFieldMask,
} from "@/core/shared/square";

const TEXT = "COSMAC";
const SIZE = 900;
const FULL_MATRIX = import.meta.env.MODE === "rigidity";

interface Frame {
  readonly rgba: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

interface Point {
  readonly x: number;
  readonly y: number;
}

type Cells = "hex" | "square" | "triangle";
type Colours = 2 | 4 | 8;
type Field = "rect" | 8;
type Rgb = readonly [number, number, number];

interface SymbolCase {
  readonly id: string;
  readonly cells: Cells;
  readonly colours: Colours;
  readonly field: Field;
  readonly rows: number;
  readonly cols: number;
  readonly bits: number;
  readonly frame: Frame;
  /** Kept-cell centres in raster pixels, in payload order. */
  readonly centres: readonly Point[];
  readonly palette: readonly Rgb[];
  readonly cellSizePx: number;
}

function raster(svg: string): Frame {
  const rendered = new Resvg(svg, {
    background: "#ffffff",
    fitTo: { mode: "width", value: SIZE },
  }).render();
  return {
    rgba: new Uint8ClampedArray(rendered.pixels),
    width: rendered.width,
    height: rendered.height,
  };
}

const HEX_CELL_W = 20;
const HEX_R = HEX_CELL_W / Math.sqrt(3);
const HEX_PITCH = 1.5 * HEX_R;
const FRAME = 0.8 * 20;
const QUIET = 1.2 * 20;
const TIMING_GUTTER = 0.08 * 20;
const RECT_GRID_X = QUIET + FRAME + TIMING_GUTTER;

const TRI_CELL_H = 20;
const TRI_CELL_W = 20 * 1.2;
const TRI_GAP = TRI_CELL_H * GAP_RATIO;
const TRI_GRID_X = TRI_CELL_W * 1.2 + TRI_CELL_W * 0.8 + TRI_CELL_W * 0.08;

function keptCentres(
  rows: number,
  cols: number,
  mask: Uint8Array,
  centre: (row: number, col: number) => Point,
): Point[] {
  const out: Point[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      if (mask[row * cols + col]) out.push(centre(row, col));
    }
  }
  return out;
}

function buildCase(cells: Cells, colours: Colours, field: Field): SymbolCase {
  const options = { colours, ecLevel: "M" as const, field };

  let rows: number;
  let cols: number;
  let barcodeField: Field;
  let svg: string;
  let centresInUnits: Point[];

  if (cells === "hex") {
    const barcode = encodeHexBarcode(TEXT, options);
    rows = barcode.rows;
    cols = barcode.cols;
    barcodeField = barcode.field as Field;
    svg = renderHexBarcodeSvg(barcode, { pixelSize: SIZE });
    centresInUnits = keptCentres(rows, cols, hexFieldMask(rows, cols, barcodeField), (row, col) => ({
      x: RECT_GRID_X + (col + 0.5) * HEX_CELL_W + (row % 2 === 1 ? HEX_CELL_W / 2 : 0),
      y: RECT_GRID_X + HEX_R + row * HEX_PITCH,
    }));
  } else if (cells === "square") {
    const barcode = encodeSquareBarcode(TEXT, options);
    rows = barcode.rows;
    cols = barcode.cols;
    barcodeField = barcode.field as Field;
    svg = renderSquareBarcodeSvg(barcode, { pixelSize: SIZE });
    centresInUnits = keptCentres(rows, cols, squareFieldMask(rows, cols, barcodeField), (row, col) => ({
      x: RECT_GRID_X + (col + 0.5) * 20,
      y: RECT_GRID_X + (row + 0.5) * 20,
    }));
  } else {
    const barcode = encodeTriangleBarcode(TEXT, options);
    rows = barcode.rows;
    cols = barcode.cols;
    barcodeField = barcode.field as Field;
    svg = renderTriangleBarcodeSvg(barcode, { pixelSize: SIZE });
    centresInUnits = keptCentres(rows, cols, triangleFieldMask(rows, cols, barcodeField), (row, col) => {
      const y = TRI_GRID_X + row * (TRI_CELL_H + TRI_GAP);
      const x = TRI_GRID_X + (col * TRI_CELL_W) / 2;
      return {
        x: x + TRI_CELL_W / 2,
        y: y + (isTriangleUp(row, col) ? 2 / 3 : 1 / 3) * TRI_CELL_H,
      };
    });
  }

  const frame = raster(svg);
  const viewBox = svg.match(/viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/);
  if (!viewBox) throw new Error(`${cells} symbol has no viewBox`);
  const originX = Number(viewBox[1]);
  const originY = Number(viewBox[2]);
  const scaleX = frame.width / Number(viewBox[3]);
  const scaleY = frame.height / Number(viewBox[4]);

  return {
    id: `${cells}-${colours}-${field === "rect" ? "rect" : `f${field}`}`,
    cells,
    colours,
    field,
    rows,
    cols,
    bits: bitsForColours(colours),
    frame,
    centres: centresInUnits.map((point) => ({
      x: (point.x - originX) * scaleX,
      y: (point.y - originY) * scaleY,
    })),
    palette: PALETTE_RGB[colours as LatticeColours],
    cellSizePx: 20 * Math.min(scaleX, scaleY),
  };
}

const CASES: readonly SymbolCase[] = (() => {
  const specs: readonly (readonly [Cells, Colours, Field])[] = [
    ["hex", 2, "rect"],
    ["hex", 4, "rect"],
    ["hex", 8, "rect"],
    ["square", 2, "rect"],
    ["square", 4, "rect"],
    ["square", 8, "rect"],
    ["triangle", 2, "rect"],
    ["triangle", 4, "rect"],
    ["triangle", 8, "rect"],
    ["hex", 8, 8],
    ["square", 4, 8],
    ["triangle", 8, 8],
  ];
  return specs.map(([cells, colours, field]) => buildCase(cells, colours, field));
})();

function cloneFrame(frame: Frame): Frame {
  return { rgba: new Uint8ClampedArray(frame.rgba), width: frame.width, height: frame.height };
}

function sampleAverage(frame: Frame, x: number, y: number): Rgb {
  const cx = Math.round(x);
  const cy = Math.round(y);
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  for (let dy = -1; dy <= 1; dy++) {
    const py = cy + dy;
    if (py < 0 || py >= frame.height) continue;
    for (let dx = -1; dx <= 1; dx++) {
      const px = cx + dx;
      if (px < 0 || px >= frame.width) continue;
      const i = (py * frame.width + px) * 4;
      r += frame.rgba[i];
      g += frame.rgba[i + 1];
      b += frame.rgba[i + 2];
      count++;
    }
  }
  return count === 0 ? [255, 255, 255] : [r / count, g / count, b / count];
}

function nearestIndex(rgb: Rgb, palette: readonly Rgb[]): number {
  let best = 0;
  let bestDistance = Infinity;
  for (let i = 0; i < palette.length; i++) {
    const dr = rgb[0] - palette[i][0];
    const dg = rgb[1] - palette[i][1];
    const db = rgb[2] - palette[i][2];
    const distance = dr * dr + dg * dg + db * db;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = i;
    }
  }
  return best;
}

function paintDisc(frame: Frame, cx: number, cy: number, radius: number, rgb: Rgb): void {
  const r2 = radius * radius;
  const x0 = Math.max(0, Math.floor(cx - radius));
  const x1 = Math.min(frame.width - 1, Math.ceil(cx + radius));
  const y0 = Math.max(0, Math.floor(cy - radius));
  const y1 = Math.min(frame.height - 1, Math.ceil(cy + radius));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy > r2) continue;
      const i = (y * frame.width + x) * 4;
      frame.rgba[i] = rgb[0];
      frame.rgba[i + 1] = rgb[1];
      frame.rgba[i + 2] = rgb[2];
      frame.rgba[i + 3] = 255;
    }
  }
}

function fillRect(frame: Frame, x0: number, y0: number, x1: number, y1: number, rgb: Rgb): void {
  const left = Math.max(0, Math.floor(x0));
  const top = Math.max(0, Math.floor(y0));
  const right = Math.min(frame.width, Math.ceil(x1));
  const bottom = Math.min(frame.height, Math.ceil(y1));
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const i = (y * frame.width + x) * 4;
      frame.rgba[i] = rgb[0];
      frame.rgba[i + 1] = rgb[1];
      frame.rgba[i + 2] = rgb[2];
      frame.rgba[i + 3] = 255;
    }
  }
}

function headerCellCount(c: SymbolCase): number {
  return Math.ceil((8 * 8) / c.bits);
}

/** Replaces the first `count` kept cells with a different palette colour. */
function flipHeaderCells(c: SymbolCase, count: number): Frame {
  const out = cloneFrame(c.frame);
  const radius = c.cellSizePx * 0.42;
  for (let i = 0; i < count && i < c.centres.length; i++) {
    const point = c.centres[i];
    const current = nearestIndex(sampleAverage(c.frame, point.x, point.y), c.palette);
    const target = c.palette[(current + c.palette.length / 2) % c.palette.length];
    paintDisc(out, point.x, point.y, radius, target);
  }
  return out;
}

/** A centred white rectangle covering `fraction` of the lattice bounding box. */
function burstOcclusion(c: SymbolCase, fraction: number): Frame {
  const out = cloneFrame(c.frame);
  const xs = c.centres.map((point) => point.x);
  const ys = c.centres.map((point) => point.y);
  const minX = Math.min(...xs) - c.cellSizePx / 2;
  const maxX = Math.max(...xs) + c.cellSizePx / 2;
  const minY = Math.min(...ys) - c.cellSizePx / 2;
  const maxY = Math.max(...ys) + c.cellSizePx / 2;
  const width = (maxX - minX) * Math.sqrt(fraction);
  const height = (maxY - minY) * Math.sqrt(fraction);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  fillRect(out, cx - width / 2, cy - height / 2, cx + width / 2, cy + height / 2, [255, 255, 255]);
  return out;
}

/** Keystone projection: the top edge shrinks by cos(angle), the bottom stays put. */
function perspectiveWarp(c: SymbolCase, degrees: number): { frame: Frame; centres: Point[] } {
  if (degrees === 0) return { frame: c.frame, centres: [...c.centres] };
  const k = 1 - Math.cos((degrees * Math.PI) / 180);
  const { width, height } = c.frame;
  const topInset = (width * k) / 2;
  const destQuad: Point[] = [
    { x: topInset, y: 0 },
    { x: width - topInset, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
  ];
  const [p0, p1, p2, p3] = destQuad;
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
  const forward = [p1.x - p0.x + g * p1.x, p3.x - p0.x + h * p3.x, p0.x, p1.y - p0.y + g * p1.y, p3.y - p0.y + h * p3.y, p0.y, g, h];
  const [a, b, cc, d, e, f] = [forward[0], forward[1], forward[2], forward[3], forward[4], forward[5]];
  const det3 = a * (e * 1 - f * h) - b * (d * 1 - f * g) + cc * (d * h - e * g);
  const s = 1 / det3;
  const inverse = [
    (e - f * h) * s, (cc * h - b) * s, (b * f - cc * e) * s,
    (f * g - d) * s, (a - cc * g) * s, (cc * d - a * f) * s,
    (d * h - e * g) * s, (b * g - a * h) * s, (a * e - b * d) * s,
  ];
  const out = new Uint8ClampedArray(c.frame.rgba.length);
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
      const tx = sx - x0;
      const ty = sy - y0;
      const dst = (y * width + x) * 4;
      for (let channel = 0; channel < 3; channel++) {
        const i00 = (y0 * width + x0) * 4 + channel;
        const i10 = i00 + 4;
        const i01 = i00 + width * 4;
        const i11 = i01 + 4;
        const v00 = c.frame.rgba[i00];
        const v10 = c.frame.rgba[i10];
        const v01 = c.frame.rgba[i01];
        const v11 = c.frame.rgba[i11];
        out[dst + channel] = v00 + (v10 - v00) * tx + (v01 - v00) * ty + (v00 - v10 - v01 + v11) * tx * ty;
      }
    }
  }
  const centres = c.centres.map((point) => {
    const u = point.x / (width - 1);
    const v = point.y / (height - 1);
    const den = g * u + h * v + 1;
    return { x: (a * u + b * v + cc) / den, y: (d * u + e * v + f) / den };
  });
  return { frame: { rgba: out, width, height }, centres };
}

/** Separable box blur with clamped edges. */
function boxBlur(frame: Frame, radius: number): Frame {
  if (radius < 1) return frame;
  const { width, height, rgba } = frame;
  const horizontal = new Uint8ClampedArray(rgba.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dst = (y * width + x) * 4;
      for (let channel = 0; channel < 3; channel++) {
        let sum = 0;
        for (let dx = -radius; dx <= radius; dx++) {
          const sx = Math.min(width - 1, Math.max(0, x + dx));
          sum += rgba[(y * width + sx) * 4 + channel];
        }
        horizontal[dst + channel] = sum / (2 * radius + 1);
      }
      horizontal[dst + 3] = rgba[dst + 3];
    }
  }
  const out = new Uint8ClampedArray(rgba.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dst = (y * width + x) * 4;
      for (let channel = 0; channel < 3; channel++) {
        let sum = 0;
        for (let dy = -radius; dy <= radius; dy++) {
          const sy = Math.min(height - 1, Math.max(0, y + dy));
          sum += horizontal[(sy * width + x) * 4 + channel];
        }
        out[dst + channel] = sum / (2 * radius + 1);
      }
      out[dst + 3] = rgba[dst + 3];
    }
  }
  return { rgba: out, width, height };
}

/** Min filter, which spreads dark/coloured ink into the light background. */
function inkBleed(frame: Frame, radius: number): Frame {
  if (radius < 1) return frame;
  const { width, height, rgba } = frame;
  const horizontal = new Uint8ClampedArray(rgba.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dst = (y * width + x) * 4;
      for (let channel = 0; channel < 3; channel++) {
        let low = 255;
        for (let dx = -radius; dx <= radius; dx++) {
          const sx = Math.min(width - 1, Math.max(0, x + dx));
          low = Math.min(low, rgba[(y * width + sx) * 4 + channel]);
        }
        horizontal[dst + channel] = low;
      }
      horizontal[dst + 3] = rgba[dst + 3];
    }
  }
  const out = new Uint8ClampedArray(rgba.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dst = (y * width + x) * 4;
      for (let channel = 0; channel < 3; channel++) {
        let low = 255;
        for (let dy = -radius; dy <= radius; dy++) {
          const sy = Math.min(height - 1, Math.max(0, y + dy));
          low = Math.min(low, horizontal[(sy * width + x) * 4 + channel]);
        }
        out[dst + channel] = low;
      }
      out[dst + 3] = rgba[dst + 3];
    }
  }
  return { rgba: out, width, height };
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function addNoise(frame: Frame, amplitude: number): Frame {
  const out = cloneFrame(frame);
  const random = mulberry32(0xc05aac);
  for (let i = 0; i < out.rgba.length; i += 4) {
    for (let channel = 0; channel < 3; channel++) {
      out.rgba[i + channel] = out.rgba[i + channel] + (random() * 2 - 1) * amplitude;
    }
  }
  return out;
}

function addGlare(frame: Frame, radiusFraction: number): Frame {
  const out = cloneFrame(frame);
  const { width, height } = frame;
  const cx = width * 0.68;
  const cy = height * 0.32;
  const radius = Math.min(width, height) * radiusFraction;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const distance = Math.hypot(x - cx, y - cy) / radius;
      if (distance >= 1) continue;
      const falloff = 1 - distance;
      const strength = falloff * falloff * (3 - 2 * falloff) * 0.92;
      const i = (y * width + x) * 4;
      for (let channel = 0; channel < 3; channel++) {
        out.rgba[i + channel] = out.rgba[i + channel] + (255 - out.rgba[i + channel]) * strength;
      }
    }
  }
  return out;
}

/** Decodes the known cell centres directly, isolating data damage from frame location. */
function probeLattice(c: SymbolCase, frame: Frame, centres: readonly Point[]): string | null {
  const symbols = new Uint8Array(centres.length);
  for (let i = 0; i < centres.length; i++) {
    symbols[i] = nearestIndex(sampleAverage(frame, centres[i].x, centres[i].y), c.palette);
  }
  const outcome = decodeLattice(symbols, c.bits, c.rows, c.cols);
  return outcome.ok ? null : outcome.reason;
}

type Tag = "ok" | "locate" | "header" | "rs" | "crc" | "payload" | "data" | "wrong";

interface Attempt {
  readonly pass: boolean;
  readonly tag: Tag;
  readonly raw: string;
}

function tagFor(reason: string): Tag {
  if (/bad magic|header says|grid mismatch|not enough cells|codeword beyond/i.test(reason)) {
    return "header";
  }
  if (/crc mismatch/i.test(reason)) return "crc";
  if (/^rs:/i.test(reason)) return "rs";
  if (/compressed|item table/i.test(reason)) return "payload";
  return "data";
}

function evaluate(c: SymbolCase, frame: Frame, centres: readonly Point[] = c.centres): Attempt {
  const hit = decodeLatticeFrame(frame.rgba, frame.width, frame.height);
  if (hit?.text === TEXT) return { pass: true, tag: "ok", raw: "decoded" };
  if (hit) return { pass: false, tag: "wrong", raw: `decoded "${hit.text}"` };
  let reason: string | null;
  try {
    reason = probeLattice(c, frame, centres);
  } catch (error) {
    reason = `probe: ${(error as Error).message}`;
  }
  if (reason === null) {
    return { pass: false, tag: "locate", raw: "direct grid decode succeeded; scan missed the frame" };
  }
  return { pass: false, tag: tagFor(reason), raw: reason };
}

const TAG_LABEL: Record<Tag, string> = {
  ok: "ok",
  locate: "loc",
  header: "hdr",
  rs: "rs",
  crc: "crc",
  payload: "pay",
  data: "dat",
  wrong: "bad",
};

interface Sweep {
  readonly lastPass: number;
  readonly firstFail: number | null;
  readonly firstFailAttempt: Attempt | null;
}

function sweep(c: SymbolCase, levels: readonly number[], make: (level: number) => { frame: Frame; centres: Point[] }): Sweep {
  let lastPass = 0;
  for (const level of levels) {
    const { frame, centres } = make(level);
    const attempt = evaluate(c, frame, centres);
    if (!attempt.pass) {
      return { lastPass, firstFail: level, firstFailAttempt: attempt };
    }
    lastPass = level;
  }
  return { lastPass, firstFail: null, firstFailAttempt: null };
}

const HEADER_LEVELS = [1, 2, 4, 8, 16, 22, 24, 32, 48, 64] as const;
const BURST_LEVELS = [2, 5, 10, 15, 20, 25, 30, 35, 40, 50, 60] as const;
const PERSPECTIVE_LEVELS = [15, 30, 40] as const;
const BLEED_LEVELS = [1, 2, 3] as const;
const BLUR_LEVELS = [1, 2, 3] as const;
const NOISE_LEVELS = [10, 25, 50] as const;
const GLARE_LEVELS = [0.15, 0.25, 0.35] as const;

interface Measurement {
  readonly baseline: Attempt;
  readonly perspective: readonly Attempt[];
  readonly bleed: readonly Attempt[];
  readonly blur: readonly Attempt[];
  readonly noise: readonly Attempt[];
  readonly glare: readonly Attempt[];
  readonly header: Sweep;
  readonly burst: Sweep;
}

function measure(c: SymbolCase): Measurement {
  return {
    baseline: evaluate(c, c.frame),
    perspective: PERSPECTIVE_LEVELS.map((degrees) => {
      const warped = perspectiveWarp(c, degrees);
      return evaluate(c, warped.frame, warped.centres);
    }),
    bleed: BLEED_LEVELS.map((radius) => evaluate(c, inkBleed(c.frame, radius))),
    blur: BLUR_LEVELS.map((radius) => evaluate(c, boxBlur(c.frame, radius))),
    noise: NOISE_LEVELS.map((amplitude) => evaluate(c, addNoise(c.frame, amplitude))),
    glare: GLARE_LEVELS.map((fraction) => evaluate(c, addGlare(c.frame, fraction))),
    header: sweep(c, [...new Set([...HEADER_LEVELS, headerCellCount(c), headerCellCount(c) + 1])].sort((a, b) => a - b), (count) => ({
      frame: flipHeaderCells(c, count),
      centres: [...c.centres],
    })),
    burst: sweep(c, BURST_LEVELS, (percent) => ({
      frame: burstOcclusion(c, percent / 100),
      centres: [...c.centres],
    })),
  };
}

function pad(value: string, width: number): string {
  return value.length >= width ? value : value + " ".repeat(width - value.length);
}

function describeFailure(attempt: Attempt): string {
  const raw = attempt.raw.length > 96 ? `${attempt.raw.slice(0, 93)}...` : attempt.raw;
  return `${TAG_LABEL[attempt.tag]} — ${raw}`;
}

describe("COSMAC rigidity harness", () => {
  it("decodes the clean baseline of every symbol at its known cell centres", { timeout: 180000 }, () => {
    expect(CASES).toHaveLength(12);
    for (const c of CASES) {
      const hit = decodeLatticeFrame(c.frame.rgba, c.frame.width, c.frame.height);
      expect(hit, `${c.id} baseline`).toMatchObject({
        text: TEXT,
        cells: c.cells,
        colours: c.colours,
      });

      // The header-damage sweep is only meaningful if these centres are right.
      expect(probeLattice(c, c.frame, c.centres), `${c.id} coordinate probe`).toBeNull();
      const damaged = probeLattice(c, flipHeaderCells(c, headerCellCount(c)), c.centres);
      expect(damaged, `${c.id} header self-check`).not.toBeNull();
      expect(tagFor(damaged!), `${c.id} header self-check`).toBe("header");

      // Guards the burst fill: an all-white lattice cannot decode.
      const blanked = probeLattice(c, burstOcclusion(c, 1), c.centres);
      expect(blanked, `${c.id} burst self-check`).not.toBeNull();
    }
  });

  it("reports the degradation matrix and thresholds", { timeout: 1800000 }, () => {
    if (!FULL_MATRIX) {
      console.log("[rigidity] full matrix skipped; run `npm run rigidity`.");
      return;
    }

    const measurements = CASES.map((c) => ({ c, m: measure(c) }));
    const lines: string[] = [];
    lines.push("");
    lines.push(`COSMAC rigidity harness — ${SIZE}px raster, EC M, payload "${TEXT}"`);
    lines.push(
      "legend: ok decoded | loc frame not located (known grid decodes) | hdr header bytes | rs Reed-Solomon | crc CRC-16 | pay payload | dat other data | bad wrong text",
    );
    lines.push(
      "levels: p=keystone degrees | ink/blur=radius px | n=uniform noise amplitude | gl=glare radius fraction | hdrN=last flipped header cells | brst%=last occluded area",
    );
    lines.push("");

    const columnLabels = [
      "base",
      "p15",
      "p30",
      "p40",
      "ink1",
      "ink2",
      "ink3",
      "blr1",
      "blr2",
      "blr3",
      "n10",
      "n25",
      "n50",
      "gl15",
      "gl25",
      "gl35",
      "hdrN",
      "brst%",
    ];
    const rowFor = (id: string, cells: readonly string[]): string =>
      `${pad(id, 18)} ${cells.map((cell) => pad(cell, 5)).join(" ")}`;
    lines.push(rowFor("symbol", columnLabels));
    lines.push(`${"-".repeat(18)} ${columnLabels.map(() => "-".repeat(5)).join(" ")}`);

    for (const { c, m } of measurements) {
      const attempts = [
        m.baseline,
        ...m.perspective,
        ...m.bleed,
        ...m.blur,
        ...m.noise,
        ...m.glare,
      ];
      const headerCell = m.header.firstFail === null ? `≥${m.header.lastPass}` : `${m.header.lastPass}`;
      const burstCell = m.burst.firstFail === null ? `≥${m.burst.lastPass}` : `${m.burst.lastPass}`;
      lines.push(
        rowFor(c.id, [
          ...attempts.map((attempt) => TAG_LABEL[attempt.tag]),
          headerCell,
          burstCell,
        ]),
      );
    }

    lines.push("");
    lines.push("HEADER CELL FLIPS — first failing count; cells are replaced with a different palette colour");
    lines.push(`${pad("symbol", 18)} ${pad("bits", 5)} ${pad("hdr", 5)} ${pad("pass≤", 7)} ${pad("fail@", 7)} reason`);
    for (const { c, m } of measurements) {
      const fail = m.header.firstFail === null ? "none" : String(m.header.firstFail);
      const reason = m.header.firstFailAttempt ? describeFailure(m.header.firstFailAttempt) : "all tested levels passed";
      lines.push(
        `${pad(c.id, 18)} ${pad(String(c.bits), 5)} ${pad(String(headerCellCount(c)), 5)} ${pad(String(m.header.lastPass), 7)} ${pad(fail, 7)} ${reason}`,
      );
    }

    lines.push("");
    lines.push("BURST OCCLUSION — centred white rectangle; percentage of the lattice bounding-box area");
    lines.push(`${pad("symbol", 18)} ${pad("pass≤", 7)} ${pad("fail@", 7)} reason`);
    for (const { c, m } of measurements) {
      const fail = m.burst.firstFail === null ? "none" : `${m.burst.firstFail}%`;
      const reason = m.burst.firstFailAttempt ? describeFailure(m.burst.firstFailAttempt) : "all tested levels passed";
      lines.push(`${pad(c.id, 18)} ${pad(`${m.burst.lastPass}%`, 7)} ${pad(fail, 7)} ${reason}`);
    }

    const details: string[] = [];
    const labels = [
      "perspective 15°",
      "perspective 30°",
      "perspective 40°",
      "ink bleed r1",
      "ink bleed r2",
      "ink bleed r3",
      "blur r1",
      "blur r2",
      "blur r3",
      "noise ±10",
      "noise ±25",
      "noise ±50",
      "glare 0.15",
      "glare 0.25",
      "glare 0.35",
    ];
    for (const { c, m } of measurements) {
      const attempts = [
        m.baseline,
        ...m.perspective,
        ...m.bleed,
        ...m.blur,
        ...m.noise,
        ...m.glare,
      ];
      for (let i = 1; i < attempts.length; i++) {
        if (!attempts[i].pass) details.push(`${c.id} ${labels[i - 1]}: ${describeFailure(attempts[i])}`);
      }
    }
    if (details.length > 0) {
      lines.push("");
      lines.push("FIXED-LEVEL FAILURES");
      for (const line of details.slice(0, 80)) lines.push(line);
      if (details.length > 80) lines.push(`... ${details.length - 80} more`);
    }

    process.stdout.write(`${lines.join("\n")}\n`);
    expect(measurements.every(({ m }) => m.baseline.pass)).toBe(true);
  });
});
