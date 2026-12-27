import { Resvg } from "@resvg/resvg-js";
import { describe, expect, it } from "vitest";
import {
  decodeTriangleBarcode,
  encodeTriangleBarcode,
  GAP_RATIO,
  isTriangleUp,
  renderTriangleBarcodeSvg,
  triangleFieldCells,
  triangleFieldMask,
} from "@/core/shared/triangle";
import {
  encodeHexBarcode,
  hexFieldCells,
  hexFieldMask,
  renderHexBarcodeSvg,
} from "@/core/shared/hex";
import {
  decodeSquareBarcode,
  encodeSquareBarcode,
  renderSquareBarcodeSvg,
  squareFieldCells,
  squareFieldMask,
  squarePocketMask,
  squareTotalCells,
} from "@/core/shared/square";
import { decodeLatticeFrame } from "@/core/decoder/scan";
import {
  HEADER_BYTES,
  LEGACY_EC_BYTES,
  bytesToSymbols,
  decodeLattice,
  encodeLatticePayload,
  fieldShape,
  locateShapedContour,
  shapedCellOverhang,
  shapedTickOffset,
} from "@/core/shared/lattice";
import { rsEncodeBlock } from "@/core/shared/rs-codec";
import {
  DEFAULT_CONFIG,
  FIELD_OPTIONS,
  MODULE_PATTERNS,
  MODULE_STYLES,
  PALETTE_PRESETS,
  decoderPaletteFor,
  dynamicCellScale,
  encodeSymbol,
  encodeSymbolOutcome,
  findColorWarnings,
  paletteFor,
  versionCapacities,
} from "@/features/studio/cosmac";

interface Frame {
  readonly rgba: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

function raster(svg: string, width: number): Frame {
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

function rotate(frame: Frame): Frame {
  const out = new Uint8ClampedArray(frame.rgba.length);
  const width = frame.height;
  for (let y = 0; y < frame.height; y++) {
    for (let x = 0; x < frame.width; x++) {
      const source = (y * frame.width + x) * 4;
      const target = (x * width + (frame.height - 1 - y)) * 4;
      out[target] = frame.rgba[source];
      out[target + 1] = frame.rgba[source + 1];
      out[target + 2] = frame.rgba[source + 2];
      out[target + 3] = frame.rgba[source + 3];
    }
  }
  return { rgba: out, width, height: frame.width };
}

/** A symbol printed small inside a 1280x720 camera frame. */
function photoFrame(svg: string, symbolWidth: number, page = 236, offsetX = 0, offsetY = 0): Frame {
  const symbol = raster(svg, symbolWidth);
  const width = 1280;
  const out = new Uint8ClampedArray(width * 720 * 4).fill(page);
  for (let i = 3; i < out.length; i += 4) out[i] = 255;
  const ox = Math.round((width - symbol.width) / 2) + offsetX;
  const oy = Math.round((720 - symbol.height) / 2) + offsetY;
  for (let y = 0; y < symbol.height; y++) {
    const ty = y + oy;
    if (ty < 0 || ty >= 720) continue;
    for (let x = 0; x < symbol.width; x++) {
      const tx = x + ox;
      if (tx < 0 || tx >= width) continue;
      out.set(symbol.rgba.subarray((y * symbol.width + x) * 4, (y * symbol.width + x + 1) * 4), (ty * width + tx) * 4);
    }
  }
  return { rgba: out, width, height: 720 };
}

/** Rotates about the centre with bilinear sampling, like a hand-held camera. */
function tiltFrame(frame: Frame, degrees: number): Frame {
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const width = frame.width;
  const height = frame.height;
  const out = new Uint8ClampedArray(frame.rgba.length).fill(236);
  for (let i = 3; i < out.length; i += 4) out[i] = 255;
  const cx = width / 2;
  const cy = height / 2;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const fx = cx + (x - cx) * cos + (y - cy) * sin;
      const fy = cy - (x - cx) * sin + (y - cy) * cos;
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      if (x0 < 0 || y0 < 0 || x0 >= width - 1 || y0 >= height - 1) continue;
      const tx = fx - x0;
      const ty = fy - y0;
      const d = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) {
        const a = frame.rgba[(y0 * width + x0) * 4 + c];
        const b = frame.rgba[(y0 * width + x0 + 1) * 4 + c];
        const e = frame.rgba[((y0 + 1) * width + x0) * 4 + c];
        const f = frame.rgba[((y0 + 1) * width + x0 + 1) * 4 + c];
        out[d + c] = a + (b - a) * tx + (e - a) * ty + (a - b - e + f) * tx * ty;
      }
    }
  }
  return { rgba: out, width, height };
}

function hexSvg(field: "rect" | "circle" | number, text = "https://cosmac.dev"): string {
  return renderHexBarcodeSvg(
    encodeHexBarcode(text, { colours: 8, ecLevel: "M", field }),
    { pixelSize: 1200 },
  );
}

describe("COSMAC round trips", () => {
  it("decodes a rectangular hex symbol", () => {
    const frame = raster(hexSvg("rect"), 1200);
    const hit = decodeLatticeFrame(frame.rgba, frame.width, frame.height);
    expect(hit).toMatchObject({ text: "https://cosmac.dev", cells: "hex", colours: 8 });
  });

  it("decodes a symbol drawn with the old parity size", () => {
    const text = "legacy";
    const modern = encodeLatticePayload({ text, bits: 3, ecLevel: "M", version: 1, rows: 8, cols: 16 });
    const payloadLength = (modern.codeword[4] << 8) | modern.codeword[5];
    const data = modern.codeword.slice(0, HEADER_BYTES + payloadLength);
    const legacy = rsEncodeBlock(data, LEGACY_EC_BYTES.M);
    const symbols = bytesToSymbols(legacy, 3, 8 * 16);
    const outcome = decodeLattice(symbols, 3, 8, 16);
    expect(outcome).toMatchObject({ ok: true, result: { text } });
  });

  it("decodes an octagon field", () => {
    const frame = raster(hexSvg(8), 1200);
    const hit = decodeLatticeFrame(frame.rgba, frame.width, frame.height);
    expect(hit).toMatchObject({ text: "https://cosmac.dev", cells: "hex" });
  });

  it("decodes a circle field", () => {
    const frame = raster(hexSvg("circle"), 720);
    const hit = decodeLatticeFrame(frame.rgba, frame.width, frame.height);
    expect(hit).toMatchObject({ text: "https://cosmac.dev", cells: "hex" });
  }, 35000);

  it("decodes a triangle field", () => {
    const frame = raster(hexSvg(3, "COSMAC"), 1200);
    const hit = decodeLatticeFrame(frame.rgba, frame.width, frame.height);
    expect(hit).toMatchObject({ text: "COSMAC", cells: "hex" });
  });

  it("decodes a triangle-cell symbol", () => {
    const svg = renderTriangleBarcodeSvg(
      encodeTriangleBarcode("COSMAC", { colours: 8, ecLevel: "M" }),
      { pixelSize: 1200 },
    );
    const frame = raster(svg, 1200);
    const hit = decodeLatticeFrame(frame.rgba, frame.width, frame.height);
    expect(hit).toMatchObject({ text: "COSMAC", cells: "triangle" });
  });

  it("decodes a square-cell symbol", () => {
    const svg = renderSquareBarcodeSvg(
      encodeSquareBarcode("HELLO", { colours: 4, ecLevel: "H" }),
      { pixelSize: 1200 },
    );
    const frame = raster(svg, 1200);
    const hit = decodeLatticeFrame(frame.rgba, frame.width, frame.height);
    expect(hit).toMatchObject({ text: "HELLO", cells: "square", colours: 4 });
  });

  it("decodes a small symbol inside a camera frame", () => {
    const upright = photoFrame(hexSvg("rect"), 200);
    expect(
      decodeLatticeFrame(upright.rgba, upright.width, upright.height, { rotations: true }),
      "upright",
    ).toMatchObject({ text: "https://cosmac.dev", cells: "hex" });
    const turned = rotate(upright);
    expect(
      decodeLatticeFrame(turned.rgba, turned.width, turned.height, { rotations: true }),
      "quarter-turned",
    ).toMatchObject({ text: "https://cosmac.dev", cells: "hex" });
  }, 30000);

  it("reads a symbol on a dark page", () => {
    const frame = photoFrame(hexSvg("rect"), 320, 29);
    expect(
      decodeLatticeFrame(frame.rgba, frame.width, frame.height, { rotations: true }),
      "dark page",
    ).toMatchObject({ text: "https://cosmac.dev", cells: "hex" });
  }, 30000);

  it("reads a symbol that runs off the edge of the frame", () => {
    const frame = photoFrame(hexSvg("rect"), 420, 29, 480);
    expect(
      decodeLatticeFrame(frame.rgba, frame.width, frame.height, { rotations: true }),
      "right edge cut",
    ).toMatchObject({ text: "https://cosmac.dev", cells: "hex" });
  }, 30000);

  it("reads a symbol held at a camera angle", () => {
    const upright = photoFrame(hexSvg("rect"), 320);
    for (const degrees of [5, -9, 15]) {
      const tilted = tiltFrame(upright, degrees);
      expect(
        decodeLatticeFrame(tilted.rgba, tilted.width, tilted.height, { rotations: true }),
        `${degrees} degrees`,
      ).toMatchObject({ text: "https://cosmac.dev", cells: "hex" });
    }
  }, 30000);

  it("finds a quarter-turned shaped symbol", () => {
    const frame = rotate(raster(hexSvg(8), 1200));
    const hit = decodeLatticeFrame(frame.rgba, frame.width, frame.height, { rotations: true });
    expect(hit).toMatchObject({ text: "https://cosmac.dev", cells: "hex" });
  }, 30000);

  it("decodes every shaped module pattern on a non-square grid", { timeout: 30000 }, () => {
    for (const pattern of ["hex", "triangle", "square"] as const) {
      const { svg, rows, cols } = encodeSymbol({
        ...DEFAULT_CONFIG,
        palettePreset: "classic",
        pattern,
        field: 9,
        cellScale: 0.6,
      });
      const frame = raster(svg, 1200);
      const hit = decodeLatticeFrame(frame.rgba, frame.width, frame.height, { rotations: true });
      expect(hit, `${pattern} ${rows}x${cols}`).toMatchObject({ text: "https://cosmac.dev", cells: pattern });
    }
  });

  it("reads a decagon field with a crowded tick ring", { timeout: 30000 }, () => {
    const { svg } = encodeSymbol({ ...DEFAULT_CONFIG, palettePreset: "classic", field: 10, colours: 16 });
    const frame = raster(svg, 1000);
    const hit = decodeLatticeFrame(frame.rgba, frame.width, frame.height, { rotations: true });
    expect(hit).toMatchObject({ text: "https://cosmac.dev", cells: "hex" });
  });

  it("round-trips 2, 4, 8 and 16 colours", { timeout: 30000 }, () => {
    for (const colours of [2, 4, 8, 16] as const) {
      const svg = renderHexBarcodeSvg(encodeHexBarcode("COSMAC", { colours, ecLevel: "M" }), {
        pixelSize: 900,
      });
      const frame = raster(svg, 900);
      const hit = decodeLatticeFrame(frame.rgba, frame.width, frame.height);
      expect(hit, `${colours} colours`).toMatchObject({ text: "COSMAC", cells: "hex", colours });
    }
  });

  it("decodes every colour count on an octagon field", { timeout: 60000 }, () => {
    for (const pattern of ["hex", "triangle", "square"] as const) {
      for (const colours of [2, 4, 8, 16] as const) {
        const { svg, rows, cols } = encodeSymbol({
          ...DEFAULT_CONFIG,
          palettePreset: "classic",
          pattern,
          field: 8,
          colours,
          cellScale: 1,
        });
        const frame = raster(svg, 1000);
        const hit = decodeLatticeFrame(frame.rgba, frame.width, frame.height, { rotations: true });
        expect(hit, `${pattern} ${colours} colours ${rows}x${cols}`).toMatchObject({
          text: "https://cosmac.dev",
          cells: pattern,
          colours,
        });
      }
    }
  });

  it("decodes large shaped grids above 32x32 on hex and triangle", { timeout: 120000 }, () => {
    const cases = [
      { pattern: "hex", colours: 8, field: 8, size: 64, px: 1800 },
      { pattern: "hex", colours: 4, field: "circle", size: 40, px: 1400 },
      { pattern: "hex", colours: 8, field: "circle", size: 64, px: 1800 },
      { pattern: "triangle", colours: 4, field: 8, size: 40, px: 1400 },
      { pattern: "triangle", colours: 8, field: 8, size: 64, px: 1800 },
      { pattern: "triangle", colours: 4, field: "circle", size: 40, px: 1400 },
      { pattern: "triangle", colours: 8, field: "circle", size: 64, px: 1800 },
    ] as const;
    for (const c of cases) {
      const cfg = {
        ...DEFAULT_CONFIG,
        palettePreset: c.colours === 4 ? "cmyk" : "classic",
        pattern: c.pattern,
        colours: c.colours,
        field: c.field,
        customRows: c.size,
        customCols: c.size,
        text: "cosmac.codes",
      };
      const { svg, rows, cols } = encodeSymbol(cfg);
      const frame = raster(svg, c.px);
      const hit = decodeLatticeFrame(frame.rgba, frame.width, frame.height, {
        palette: paletteFor(cfg),
        rotations: true,
      });
      expect(hit, `${c.pattern} ${c.colours}c ${c.field} ${rows}x${cols}`).toMatchObject({
        text: "cosmac.codes",
        cells: c.pattern,
        colours: c.colours,
      });
    }
  });

  it("decodes large shaped square-grid patterns without leaking dark data cells into ticks", { timeout: 60000 }, () => {
    for (const pattern of ["dot", "star", "octagon", "squircle", "diamond", "cross"] as const) {
      for (const field of [8, "circle"] as const) {
        const cfg = {
          ...DEFAULT_CONFIG,
          palettePreset: "cmyk" as const,
          pattern,
          colours: 4 as const,
          field,
          customRows: 40,
          customCols: 40,
          text: "cosmac.codes",
        };
        const { svg, rows, cols } = encodeSymbol(cfg);
        const frame = raster(svg, 1400);
        const hit = decodeLatticeFrame(frame.rgba, frame.width, frame.height, {
          palette: paletteFor(cfg),
          rotations: true,
        });
        expect(hit, `${pattern} ${field} ${rows}x${cols}`).toMatchObject({
          text: "cosmac.codes",
          cells: "square",
          colours: 4,
        });
      }
    }
  });

  it("decodes crowded small shaped symbols and dual-channel dot field=3", { timeout: 30000 }, () => {
    const cases = [
      { pattern: "square", field: 12, colours: 16, ecLevel: "M", dualChannel: false },
      { pattern: "dot", field: 3, colours: 16, ecLevel: "L", dualChannel: true },
      { pattern: "dot", field: "circle", colours: 16, ecLevel: "L", dualChannel: true },
    ] as const;
    for (const c of cases) {
      const cfg = {
        ...DEFAULT_CONFIG,
        palettePreset: "classic" as const,
        pattern: c.pattern,
        field: c.field,
        colours: c.colours,
        ecLevel: c.ecLevel,
        dualChannel: c.dualChannel,
        text: "cosmac.codes",
      };
      const { svg, rows, cols } = encodeSymbol(cfg);
      const frame = raster(svg, 1000);
      const hit = decodeLatticeFrame(frame.rgba, frame.width, frame.height, {
        palette: paletteFor(cfg),
        rotations: true,
      });
      expect(hit, `${c.pattern} f=${c.field} ${rows}x${cols}`).toMatchObject({
        text: "cosmac.codes",
        cells: "square",
        colours: c.colours,
      });
    }
  });
});

describe("COSMAC field rules", () => {
  it("keeps fewer cells than the rectangle", () => {
    const rect = hexFieldCells(12, 24, "rect");
    for (const field of ["circle", 3, 5, 6, 8, 10, 12] as const) {
      expect(hexFieldCells(12, 24, field)).toBeLessThan(rect);
    }
  });

  it("renders a shaped symbol as its own silhouette", () => {
    const svg = hexSvg(8);
    expect(svg).not.toContain("data-cosmac-lattice-plate");
    expect(svg).not.toContain("data-cosmac-lattice-finders");
    expect(svg).toContain("data-cosmac-vertex-viewfinders");
  });

  it("keeps the vertex brackets on the timing ring", () => {
    const points = (d: string): [number, number][] =>
      [...d.matchAll(/([-\d.]+),([-\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
    const lineDistance = (
      px: number,
      py: number,
      ax: number,
      ay: number,
      bx: number,
      by: number,
    ): number => {
      const dx = bx - ax;
      const dy = by - ay;
      return Math.abs((px - ax) * dy - (py - ay) * dx) / (Math.hypot(dx, dy) || 1);
    };
    const mean = (values: number[]): number => values.reduce((a, b) => a + b, 0) / values.length;
    const parallel = (edgeDeg: number, tickDeg: number): boolean => {
      const diff = (((edgeDeg - tickDeg) % 180) + 180) % 180;
      return Math.min(diff, 180 - diff) < 1;
    };

    for (const field of [3, 6, 8, "circle"] as const) {
      const code = encodeHexBarcode("https://cosmac.dev", { colours: 8, ecLevel: "M", field });
      const svg = renderHexBarcodeSvg(code, { pixelSize: 1200 });
      const fieldPath = svg.match(/<path d="(M[^"]+Z)"[^>]*data-cosmac-field-outline="true"/)?.[1];
      expect(fieldPath, `field outline ${field}`).toBeTruthy();
      const poly = points(fieldPath!);
      const edges = poly.map((a, i) => {
        const b = poly[(i + 1) % poly.length];
        return { a, b, deg: (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI };
      });
      // A tick is rotated to its own edge; the nearest parallel edge line is
      // the one it rides.
      const ticks = [...svg.matchAll(
        /<rect[^>]*transform="translate\(([-\d.]+),([-\d.]+)\) rotate\(([-\d.]+)\)"/g,
      )].map((m) => [Number(m[1]), Number(m[2]), Number(m[3])] as const);
      const corners = [...svg.matchAll(
        /<path d="M([-\d.]+),([-\d.]+) L([-\d.]+),([-\d.]+) L([-\d.]+),([-\d.]+)" fill="none"/g,
      )].map((m) => ({
        a: [Number(m[1]), Number(m[2])] as [number, number],
        o: [Number(m[3]), Number(m[4])] as [number, number],
        b: [Number(m[5]), Number(m[6])] as [number, number],
      }));
      expect(ticks.length, `ticks ${field}`).toBeGreaterThan(5);
      if (field === "circle") {
        const arcs = svg.match(/<path d="M[^"]+A[^"]+"/g) ?? [];
        expect(svg).toContain('data-cosmac-curved-viewfinders="true"');
        expect(arcs.length, "curved arcs circle").toBe(12);
        continue;
      }
      expect(corners.length, `corners ${field}`).toBeGreaterThan(2);

      // Ticks share the bracket arm line: each mark's centre is measured
      // against the nearest parallel arm segment.
      const armOffsets = ticks.map(([x, y, deg]) => {
        let best = Infinity;
        for (const c of corners) {
          for (const [p, q] of [
            [c.a, c.o],
            [c.o, c.b],
          ] as const) {
            const segDeg = (Math.atan2(q[1] - p[1], q[0] - p[0]) * 180) / Math.PI;
            if (!parallel(segDeg, deg)) continue;
            best = Math.min(best, lineDistance(x, y, p[0], p[1], q[0], q[1]));
          }
        }
        return best;
      });
      expect(mean(armOffsets.filter(Number.isFinite)), `tick arm line ${field}`).toBeLessThan(1);

      const tickRing = mean(
        ticks.map(([x, y, deg]) => {
          const own = edges.filter((edge) => parallel(edge.deg, deg));
          return Math.min(
            ...own.map((edge) => lineDistance(x, y, edge.a[0], edge.a[1], edge.b[0], edge.b[1])),
          );
        }),
      );
      // The bracket apex sits on the bisector beyond the vertex, so measure it
      // against the two edge lines that meet there.
      const cornerRing = mean(
        corners.map(({ o: [x, y] }) => {
          let vi = 0;
          for (let i = 1; i < poly.length; i++) {
            if (
              Math.hypot(x - poly[i][0], y - poly[i][1]) <
              Math.hypot(x - poly[vi][0], y - poly[vi][1])
            ) {
              vi = i;
            }
          }
          const prev = poly[(vi - 1 + poly.length) % poly.length];
          const at = poly[vi];
          const next = poly[(vi + 1) % poly.length];
          return Math.min(
            lineDistance(x, y, prev[0], prev[1], at[0], at[1]),
            lineDistance(x, y, at[0], at[1], next[0], next[1]),
          );
        }),
      );

      // Every edge's ticks span the gap between its two vertex brackets.
      const perEdge: number[][] = edges.map(() => []);
      for (const [x, y, deg] of ticks) {
        let bestEdge = -1;
        let bestDist = Infinity;
        edges.forEach((edge, i) => {
          if (!parallel(edge.deg, deg)) return;
          const d = lineDistance(x, y, edge.a[0], edge.a[1], edge.b[0], edge.b[1]);
          if (d < bestDist) {
            bestDist = d;
            bestEdge = i;
          }
        });
        if (bestEdge < 0) continue;
        const { a, b } = edges[bestEdge];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const ux = (b[0] - a[0]) / len;
        const uy = (b[1] - a[1]) / len;
        perEdge[bestEdge].push(((x - a[0]) * ux + (y - a[1]) * uy) / len);
      }
      for (const ts of perEdge) {
        if (ts.length < 2) continue;
        // The bracket arm owns the first stretch of each edge, so ticks start
        // where the arm ends rather than at the vertex itself.
        expect(Math.min(...ts), `first tick ${field}`).toBeLessThan(0.35);
        expect(Math.max(...ts), `last tick ${field}`).toBeGreaterThan(0.65);
      }

      const hexR = 20 / Math.sqrt(3);
      const rowPitch = 1.5 * hexR;
      const expected = shapedTickOffset(20, 10, {
        geometry: "hex",
        field,
        rows: code.rows,
        cols: code.cols,
        cellW: 20,
        gridW: code.cols * 20 + 10,
        gridH: (code.rows - 1) * rowPitch + 2 * hexR,
        rowPitch,
      });
      expect(tickRing, `tick ring ${field}`).toBeGreaterThan(expected - 1);
      expect(tickRing, `tick ring ${field}`).toBeLessThan(expected + 1);
      expect(Math.abs(cornerRing - tickRing), `bracket band ${field}`).toBeLessThan(
        field === "circle" ? 10 : 1,
      );
    }
  });

  it("keeps triangle field=3 symmetric, apex-terminated, and tightly ringed", () => {
    const rows = 17;
    const cols = 26;
    const mask = triangleFieldMask(rows, cols, 3);
    const keptRows: Array<{ row: number; first: number; last: number }> = [];
    for (let row = 0; row < rows; row++) {
      let first = -1;
      let last = -1;
      for (let col = 0; col < cols; col++) {
        if (!mask[row * cols + col]) continue;
        if (first < 0) first = col;
        last = col;
      }
      if (first >= 0) keptRows.push({ row, first, last });
    }
    expect(keptRows.length).toBe(13);
    expect(keptRows[keptRows.length - 1]).toEqual({ row: 16, first: 13, last: 13 });
    for (const { row, first, last } of keptRows) {
      expect(isTriangleUp(row, first)).toBe(false);
      expect(isTriangleUp(row, last)).toBe(false);
    }
    const cellH = 20;
    const cellW = cellH * 1.2;
    const barW = cellW / 2;
    const overhang = shapedCellOverhang({
      geometry: "triangle",
      field: 3,
      rows,
      cols,
      cellW: barW,
      gridW: ((cols + 1) * cellW) / 2,
      gridH: rows * cellH,
      rowPitch: cellH,
      cellH,
      mask,
    });
    expect(overhang).toBeLessThan(cellW);
  });

  it("closes triangle perimeter pockets inside the existing polygon overhang envelope", () => {
    const pentMask = triangleFieldMask(12, 20, 5);
    expect(pentMask[11 * 20 + 8]).toBe(1);
    expect(pentMask[11 * 20 + 9]).toBe(1);
    expect(pentMask[11 * 20 + 10]).toBe(1);
    expect(pentMask.reduce((a, b) => a + b, 0)).toBe(160);
    for (const field of [5, 6, 7, 8, 9, 10, 11, 12, "circle"] as const) {
      const out = encodeSymbol({
        ...DEFAULT_CONFIG,
        palettePreset: "classic",
        pattern: "triangle",
        field,
        colours: 8,
        text: "https://cosmac.dev/spec",
      });
      expect(out.rows).toBeGreaterThan(0);
      expect(out.cols).toBeGreaterThan(0);
      const mask = triangleFieldMask(out.rows, out.cols, field);
      const cellH = 20;
      const cellW = cellH * 1.2;
      const barW = cellW / 2;
      const gridW = ((out.cols + 1) * cellW) / 2;
      const gridH = out.rows * cellH;
      const overhang = shapedCellOverhang({
        geometry: "triangle",
        field,
        rows: out.rows,
        cols: out.cols,
        cellW: barW,
        gridW,
        gridH,
        rowPitch: cellH,
        cellH,
        mask,
      });
      expect(overhang, `field=${field}`).toBeLessThan(cellW);
    }
  });

  it("decodes square-field (field=4) and circle triangle symbols without rejecting valid scans", { timeout: 20000 }, () => {
    const text = "https://cosmac.dev/spec";
    for (const [pattern, field] of [
      ["triangle", 4],
      ["triangle", "circle"],
      ["hex", 4],
    ] as const) {
      const out = encodeSymbol({
        ...DEFAULT_CONFIG,
        palettePreset: "classic",
        pattern,
        field,
        colours: 8,
        text,
      });
      const frame = raster(out.svg, 900);
      expect(
        decodeLatticeFrame(frame.rgba, frame.width, frame.height),
        `${pattern}:${field}`,
      ).toMatchObject({ text });
    }
  });

  it("fills hex and square shaped masks to the existing overhang envelope", { timeout: 30000 }, () => {
    const root3 = Math.sqrt(3);
    const cellW = 20;
    const hexR = cellW / root3;
    const rowPitch = 1.5 * hexR;
    const fields = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, "circle"] as const;
    const sum = (mask: Uint8Array) => mask.reduce((a, b) => a + b, 0);

    const sq5 = squareFieldMask(16, 16, 5);
    expect(sum(sq5)).toBe(158);
    for (let col = 3; col <= 12; col++) expect(sq5[1 * 16 + col]).toBe(1);
    expect(sq5[0 * 16 + 3]).toBe(0);

    const hx7 = hexFieldMask(16, 14, 7);
    expect(sum(hx7)).toBe(159);
    expect(hx7[13 * 14 + 11]).toBe(1);
    const hx9 = hexFieldMask(16, 14, 9);
    expect(sum(hx9)).toBe(170);
    expect(hx9[14 * 14 + 3]).toBe(1);
    expect(hx9[15 * 14 + 5]).toBe(1);
    const hx11 = hexFieldMask(16, 14, 11);
    expect(sum(hx11)).toBe(176);
    expect(hx11[1 * 14 + 10]).toBe(1);
    expect(hx11[2 * 14 + 12]).toBe(1);
    expect(hx11[15 * 14 + 8]).toBe(1);
    const hxc = hexFieldMask(15, 12, "circle");
    expect(sum(hxc)).toBe(148);
    expect(hxc[0 * 12 + 8]).toBe(1);
    expect(hxc[14 * 12 + 8]).toBe(1);

    for (const geometry of ["hex", "square"] as const) {
      const maskOf = geometry === "hex" ? hexFieldMask : squareFieldMask;
      const cellsOf = geometry === "hex" ? hexFieldCells : squareFieldCells;
      const cases: Array<{
        field: (typeof fields)[number];
        rows: number;
        cols: number;
        bare: boolean;
      }> = [];
      for (const field of fields) {
        const out = encodeSymbol({
          ...DEFAULT_CONFIG,
          palettePreset: "classic",
          pattern: geometry,
          field,
          colours: 8,
        });
        cases.push({ field, rows: out.rows, cols: out.cols, bare: false });
      }
      for (const [rows, cols] of [
        [9, 13],
        [13, 17],
      ] as const) {
        for (const field of fields) cases.push({ field, rows, cols, bare: true });
      }
      for (const { field, rows, cols, bare } of cases) {
        const tag = `${geometry}:${field}:${rows}x${cols}`;
        const mask = maskOf(rows, cols, field);
        expect(cellsOf(rows, cols, field), tag).toBe(sum(mask));
        const gridW = geometry === "hex" ? cols * cellW + cellW / 2 : cols * cellW;
        const gridH = geometry === "hex" ? (rows - 1) * rowPitch + 2 * hexR : rows * cellW;
        const layout = {
          geometry,
          field,
          rows,
          cols,
          cellW,
          gridW,
          gridH,
          rowPitch: geometry === "hex" ? rowPitch : cellW,
        };
        const overhang = shapedCellOverhang(bare ? layout : { ...layout, mask });
        expect(overhang, tag).toBeLessThan(cellW);

        const { normals, limit } = fieldShape(field);
        const edges = normals.map(([ax, ay]) => {
          const gx = ax / (gridW / 2);
          const gy = ay / (gridH / 2);
          const len = Math.hypot(gx, gy) || 1;
          return { nx: gx / len, ny: gy / len, dist: limit / len };
        });
        const cellOverhang = (row: number, col: number): number => {
          const x =
            geometry === "hex"
              ? -gridW / 2 + (col + 0.5 + (row % 2 === 1 ? 0.5 : 0)) * cellW
              : -gridW / 2 + (col + 0.5) * cellW;
          const y =
            geometry === "hex"
              ? -gridH / 2 + hexR + row * rowPitch
              : -gridH / 2 + (row + 0.5) * cellW;
          const hw = cellW / 2;
          const hh = hexR / 2;
          const verts =
            geometry === "hex"
              ? [
                  [0, -hexR],
                  [hw, -hh],
                  [hw, hh],
                  [0, hexR],
                  [-hw, hh],
                  [-hw, -hh],
                ]
              : [
                  [-hw, -hw],
                  [hw, -hw],
                  [hw, hw],
                  [-hw, hw],
                ];
          let worst = -Infinity;
          for (const e of edges) {
            for (const [vx, vy] of verts) {
              const over = (x + vx) * e.nx + (y + vy) * e.ny - e.dist;
              if (over > worst) worst = over;
            }
          }
          return worst;
        };
        let maxKept = -Infinity;
        for (let row = 0; row < rows; row++) {
          for (let col = 0; col < cols; col++) {
            if (mask[row * cols + col]) maxKept = Math.max(maxKept, cellOverhang(row, col));
          }
        }
        expect(overhang, tag).toBeCloseTo(maxKept, 9);
        for (let row = 0; row < rows; row++) {
          for (let col = 0; col < cols; col++) {
            const over = cellOverhang(row, col);
            if (mask[row * cols + col]) {
              expect(over, `kept ${tag} r${row}c${col}`).toBeLessThanOrEqual(maxKept + 1e-6);
            } else {
              expect(over, `excluded ${tag} r${row}c${col}`).toBeGreaterThan(maxKept + 1e-6);
            }
          }
        }
      }
    }
  });

  it("decodes envelope-masked hex and square shaped fields", { timeout: 60000 }, () => {
    const text = "https://cosmac.dev/spec";
    for (const [pattern, field] of [
      ["hex", 7],
      ["hex", 9],
      ["hex", 11],
      ["hex", "circle"],
      ["square", 5],
      ["square", "circle"],
    ] as const) {
      const out = encodeSymbol({
        ...DEFAULT_CONFIG,
        palettePreset: "classic",
        pattern,
        field,
        colours: 8,
        text,
      });
      const frame = raster(out.svg, 1000);
      expect(
        decodeLatticeFrame(frame.rgba, frame.width, frame.height),
        `${pattern}:${field}`,
      ).toMatchObject({ text });
    }
  });

  it("counts kept cells without scanning the mask", () => {
    const sum = (mask: Uint8Array) => mask.reduce((a, b) => a + b, 0);
    for (const field of ["circle", 3, 6, 8, 12] as const) {
      for (const [rows, cols] of [
        [3, 6],
        [9, 18],
        [16, 32],
        [33, 64],
      ] as const) {
        expect(hexFieldCells(rows, cols, field), `hex ${field} ${rows}x${cols}`).toBe(
          sum(hexFieldMask(rows, cols, field)),
        );
        expect(squareFieldCells(rows, cols, field), `square ${field} ${rows}x${cols}`).toBe(
          sum(squareFieldMask(rows, cols, field)),
        );
        expect(triangleFieldCells(rows, cols, field), `triangle ${field} ${rows}x${cols}`).toBe(
          sum(triangleFieldMask(rows, cols, field)),
        );
      }
    }
  });

  it("counts interstitial pocket cells from row spans", () => {
    const fields = ["rect", "circle", 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;
    for (const field of fields) {
      for (const [rows, cols] of [
        [2, 4],
        [3, 6],
        [9, 18],
        [16, 32],
        [33, 64],
      ] as const) {
        const mask = squarePocketMask(rows, cols, field);
        const pockets = mask
          ? mask.reduce((a, b) => a + b, 0)
          : Math.max(0, rows - 1) * Math.max(0, cols - 1);
        expect(squareTotalCells(rows, cols, field, true), `${field} ${rows}x${cols}`).toBe(
          squareFieldCells(rows, cols, field) + pockets,
        );
      }
    }
  });
});

const MATERIAL_PALETTES = [
  "frosted-glass",
  "hard-enamel",
  "jewel",
  "neon-material",
  "paper",
  "wireframe",
] as const;

const PRINT_PALETTES = ["cmyk", "newsprint", "screen-print"] as const;

describe("COSMAC Studio options", () => {
  it("exposes all 9 module patterns, 3 styles, and polygon shapes 3-10 only", () => {
    expect(MODULE_PATTERNS.map((p) => p.id)).toEqual([
      "hex",
      "triangle",
      "square",
      "dot",
      "octagon",
      "diamond",
      "star",
      "squircle",
      "cross",
    ]);
    expect(MODULE_STYLES.map((s) => s.id)).toEqual(["sharp", "rounded", "inset"]);
    expect(FIELD_OPTIONS.map((f) => f.field)).toEqual([
      "rect",
      "circle",
      3,
      4,
      5,
      6,
      7,
      8,
      9,
      10,
      11,
      12,
    ]);
  });

  it("supports extensive palettes, custom colours, and warns on duplicate or low-contrast colours", () => {
    expect(Object.keys(PALETTE_PRESETS).length).toBeGreaterThanOrEqual(12);
    const ocean8 = paletteFor({ colours: 8, palettePreset: "ocean" });
    expect(ocean8).toHaveLength(8);
    expect(findColorWarnings(ocean8, "#000000", "#FFFFFF").messages).toEqual([]);

    const dup = [...ocean8];
    dup[3] = dup[1];
    const warn = findColorWarnings(dup, "#000000", "#000000");
    expect(warn.duplicateIndices.has(1)).toBe(true);
    expect(warn.duplicateIndices.has(3)).toBe(true);
    expect(warn.messages.length).toBeGreaterThan(0);
    expect(warn.finderBgWarning).not.toBeNull();
  });

  it("uses a unique display label for every palette preset", () => {
    const labels = Object.values(PALETTE_PRESETS).map((preset) => preset.label);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("ships a distinct 4- and 8-colour palette for every material finish", () => {
    for (const palettePreset of MATERIAL_PALETTES) {
      for (const colours of [4, 8] as const) {
        const palette = paletteFor({ colours, palettePreset });
        expect(palette, `${palettePreset} ${colours}`).toHaveLength(colours);
        expect(
          findColorWarnings(palette, "#000000", "#FFFFFF").messages,
          `${palettePreset} ${colours}`,
        ).toEqual([]);
      }
    }
  });

  it("decodes every material palette when the reader knows it", { timeout: 30000 }, () => {
    for (const palettePreset of MATERIAL_PALETTES) {
      const config = { ...DEFAULT_CONFIG, colours: 8 as const, palettePreset };
      const frame = raster(encodeSymbol(config).svg, 900);
      expect(
        decodeLatticeFrame(frame.rgba, frame.width, frame.height, { palette: paletteFor(config) }),
        palettePreset,
      ).toMatchObject({ text: "https://cosmac.dev", colours: 8 });
    }
  });

  it("ships nested 2-, 4-, 8- and 16-colour palettes for every preset", () => {
    const presets = Object.keys(PALETTE_PRESETS) as (keyof typeof PALETTE_PRESETS)[];
    for (const palettePreset of presets) {
      const wide = paletteFor({ colours: 16, palettePreset });
      expect(wide, palettePreset).toHaveLength(16);
      expect(
        findColorWarnings(wide, "#000000", "#FFFFFF").messages,
        palettePreset,
      ).toEqual([]);
      expect(decoderPaletteFor(palettePreset), palettePreset).toHaveLength(16);
      for (const colours of [2, 4, 8] as const) {
        const palette = paletteFor({ colours, palettePreset });
        expect(palette, `${palettePreset} ${colours}`).toHaveLength(colours);
        expect(wide.slice(0, colours), `${palettePreset} ${colours} prefix`).toEqual(palette);
      }
    }
  });

  it("decodes nested preset symbols at 2 and 16 colours", { timeout: 30000 }, () => {
    for (const palettePreset of ["vivid", "ocean"] as const) {
      const palette = decoderPaletteFor(palettePreset);
      for (const colours of [2, 16] as const) {
        const config = { ...DEFAULT_CONFIG, colours, palettePreset };
        const frame = raster(encodeSymbol(config).svg, 900);
        expect(
          decodeLatticeFrame(frame.rgba, frame.width, frame.height, { palette }),
          `${palettePreset} ${colours}`,
        ).toMatchObject({ text: "https://cosmac.dev", colours });
      }
    }
  });

  it("decodes print symbols at 16 and 2 colours from the widest palette", { timeout: 60000 }, () => {
    for (const palettePreset of PRINT_PALETTES) {
      const palette = decoderPaletteFor(palettePreset);
      for (const colours of [16, 2] as const) {
        const config = { ...DEFAULT_CONFIG, colours, palettePreset };
        const frame = raster(encodeSymbol(config).svg, 900);
        expect(
          decodeLatticeFrame(frame.rgba, frame.width, frame.height, { palette }),
          `${palettePreset} ${colours}`,
        ).toMatchObject({ text: "https://cosmac.dev", colours });
      }
    }
  });

  it("decodes a preset palette when the reader knows it", { timeout: 30000 }, () => {
    for (const palettePreset of ["pastel", "ocean"] as const) {
      const config = { ...DEFAULT_CONFIG, colours: 8 as const, palettePreset };
      const { svg } = encodeSymbol(config);
      const frame = raster(svg, 1000);
      const palette = paletteFor(config);
      expect(
        decodeLatticeFrame(frame.rgba, frame.width, frame.height, { palette }),
        `${palettePreset} with palette`,
      ).toMatchObject({ text: "https://cosmac.dev", colours: 8 });
      expect(
        decodeLatticeFrame(frame.rgba, frame.width, frame.height),
        `${palettePreset} without palette`,
      ).toBeNull();
    }
  });

  it("decodes lower colour depths from a preset's 8-colour palette", { timeout: 30000 }, () => {
    const eightPalette = paletteFor({ colours: 8, palettePreset: "pastel" });
    for (const colours of [4, 2] as const) {
      const { svg } = encodeSymbol({ ...DEFAULT_CONFIG, colours, palettePreset: "pastel" });
      const frame = raster(svg, 1000);
      expect(
        decodeLatticeFrame(frame.rgba, frame.width, frame.height, { palette: eightPalette }),
        `${colours} colours`,
      ).toMatchObject({ text: "https://cosmac.dev", colours });
    }
  });

  it("encodes polygon fields across patterns and styles", () => {
    for (const pattern of ["hex", "triangle", "dot", "cross"] as const) {
      const out = encodeSymbol({
        ...DEFAULT_CONFIG,
        text: "COSMAC",
        pattern,
        cellStyle: "rounded",
        field: 6,
        colours: 4,
        palettePreset: "bauhaus",
        finderColor: "#111111",
      });
      expect(out.svg).toContain("data-cosmac-vertex-viewfinders");
    }
  });

  it("renders the rectangle field wider than tall for every module pattern", () => {
    for (const pattern of MODULE_PATTERNS.map((p) => p.id)) {
      const { svg, rows, cols } = encodeSymbol({ ...DEFAULT_CONFIG, pattern, field: "rect" });
      const [, , width, height] = svg.match(/viewBox="([^"]+)"/)![1].split(" ").map(Number);
      expect(width / height, `${pattern} ${rows}×${cols}`).toBeGreaterThan(1.4);
    }
  });

  it("round-trips multi-block payloads beyond 255 bytes across hex, square, and triangle", () => {
    const longPayload = Array.from(
      { length: 22 },
      (_, i) => `block-${i.toString().padStart(2, "0")}=https://cosmac.dev/items/${i}`,
    ).join("&");
    expect(new TextEncoder().encode(longPayload).length).toBeGreaterThan(600);

    const hexCode = encodeHexBarcode(longPayload, { colours: 8, ecLevel: "M", field: "rect" });
    const hexFrame = raster(renderHexBarcodeSvg(hexCode), 1800);
    const hexHit = decodeLatticeFrame(hexFrame.rgba, hexFrame.width, hexFrame.height);
    expect(hexHit).toMatchObject({ text: longPayload, cells: "hex" });

    const hexOct = encodeHexBarcode(longPayload, { colours: 8, ecLevel: "Q", field: 8 });
    const hexOctFrame = raster(renderHexBarcodeSvg(hexOct), 1800);
    const hexOctHit = decodeLatticeFrame(hexOctFrame.rgba, hexOctFrame.width, hexOctFrame.height);
    expect(hexOctHit).toMatchObject({ text: longPayload, cells: "hex" });

    const sqCode = encodeSquareBarcode(longPayload, { colours: 8, ecLevel: "M", field: "rect" });
    const sqFrame = raster(renderSquareBarcodeSvg(sqCode), 1800);
    const sqHit = decodeLatticeFrame(sqFrame.rgba, sqFrame.width, sqFrame.height);
    expect(sqHit).toMatchObject({ text: longPayload, cells: "square" });

    const triCode = encodeTriangleBarcode(longPayload, { colours: 8, ecLevel: "M", field: "rect" });
    const triFrame = raster(renderTriangleBarcodeSvg(triCode), 1800);
    const triHit = decodeLatticeFrame(triFrame.rgba, triFrame.width, triFrame.height);
    expect(triHit).toMatchObject({ text: longPayload, cells: "triangle" });
  }, 30000);

  it("increases grid modules as error correction scales from L to H", () => {
    const sample =
      "https://cosmac.dev/items/ec-scaling-0123456789-abcdefghijklmnopqrstuvwxyz-ABCDEFGHIJKLMNOPQRSTUVWXYZ-x7k9p2w8q4z6r1t5y3u0i9o8p7a6s5d";
    const cellsFor = (ecLevel: "L" | "M" | "Q" | "H") => {
      const code = encodeHexBarcode(sample, { colours: 8, ecLevel, field: "rect" });
      return code.rows * code.cols;
    };
    const l = cellsFor("L");
    const m = cellsFor("M");
    const q = cellsFor("Q");
    const h = cellsFor("H");
    expect(h).toBeGreaterThan(l);
    expect(m).toBeGreaterThanOrEqual(l);
    expect(q).toBeGreaterThanOrEqual(m);
    expect(h).toBeGreaterThanOrEqual(q);
  });

  it("scales cellScale dynamically with payload and round-trips at 0.45 scale with gap and rounded cells", () => {
    expect(dynamicCellScale(20)).toBe(1);
    expect(dynamicCellScale(600)).toBeLessThan(1);
    expect(dynamicCellScale(5000)).toBe(0.45);

    const shortOut = encodeSymbol({ ...DEFAULT_CONFIG, autoCellScale: true, text: "HI" });
    const longOut = encodeSymbol({ ...DEFAULT_CONFIG, autoCellScale: true, text: "A".repeat(500) });
    expect(longOut.cellScale).toBeLessThan(shortOut.cellScale);

    const normalOut = encodeSymbol({ ...DEFAULT_CONFIG, text: "HI", cellScale: 1 });
    const denseOut = encodeSymbol({ ...DEFAULT_CONFIG, palettePreset: "classic", text: "HI", cellScale: 0.5 });
    expect(denseOut.usedCells).toBeGreaterThan(normalOut.usedCells);
    expect(denseOut.capacityBytes).toBeGreaterThan(normalOut.capacityBytes);
    const denseFrame = raster(denseOut.svg, 1200);
    expect(decodeLatticeFrame(denseFrame.rgba, denseFrame.width, denseFrame.height)).toMatchObject({ text: "HI" });

    const code = encodeHexBarcode("COSMAC-DENSE", { colours: 8, ecLevel: "M", field: "rect" });
    const svg = renderHexBarcodeSvg(code, {
      cellScale: 0.45,
      cellGap: 0.1,
      cellRadius: 0.4,
      cellStyle: "rounded",
    });
    const frame = raster(svg, 1200);
    const hit = decodeLatticeFrame(frame.rgba, frame.width, frame.height);
    expect(hit).toMatchObject({ text: "COSMAC-DENSE", cells: "hex" });
  });

  it("densifies hex, triangle, and square grids smoothly from cell scale 0.70 to 0.99", () => {
    for (const pattern of ["hex", "triangle", "square"] as const) {
      const areas: number[] = [];
      for (let step = 70; step <= 99; step += 1) {
        const out = encodeSymbol({ ...DEFAULT_CONFIG, pattern, text: "CELL-SCALE-SWEEP", cellScale: step / 100 });
        areas.push(out.rows * out.cols);
      }
      for (let i = 1; i < areas.length; i += 1) {
        expect(areas[i], `${pattern} at ${(i + 70) / 100}`).toBeLessThanOrEqual(areas[i - 1]);
      }
      expect(new Set(areas).size, pattern).toBeGreaterThan(1);
      expect(areas[areas.length - 1], pattern).toBeLessThan(areas[0]);

      const dense = encodeSymbol({ ...DEFAULT_CONFIG, palettePreset: "classic", pattern, text: "OFF-TABLE-DENSE", cellScale: 0.72 });
      const frame = raster(dense.svg, 1200);
      expect(decodeLatticeFrame(frame.rgba, frame.width, frame.height), pattern).toMatchObject({
        text: "OFF-TABLE-DENSE",
      });
    }
  });

  it("compresses structured payloads with the baked dictionary and round-trips", () => {
    const jsonText = JSON.stringify(
      Array.from({ length: 12 }, (_, i) => ({
        id: i,
        url: `https://www.cosmac.dev/items/${i}`,
        active: true,
      })),
    );
    const rawBytes = new TextEncoder().encode(jsonText).length;
    const compressedOut = encodeSymbol({ ...DEFAULT_CONFIG, palettePreset: "classic", text: jsonText });
    expect(compressedOut.payloadBytes).toBeLessThan(rawBytes * 0.65);
    const compFrame = raster(compressedOut.svg, 1400);
    expect(decodeLatticeFrame(compFrame.rgba, compFrame.width, compFrame.height)).toMatchObject({
      text: jsonText,
    });
  });

  it("supports dual-channel encoding (+1 bit/cell) across hex, square, dot, cross, and triangle", () => {
    const singleOut = encodeSymbol({ ...DEFAULT_CONFIG, text: "DUAL-CHANNEL-TEST", cellScale: 0.5, dualChannel: false });
    const dualOut = encodeSymbol({ ...DEFAULT_CONFIG, text: "DUAL-CHANNEL-TEST", cellScale: 0.5, dualChannel: true });
    expect(dualOut.capacityBytes).toBeGreaterThan(singleOut.capacityBytes);
    for (const pattern of ["hex", "square", "dot", "cross", "triangle"] as const) {
      const out = encodeSymbol({ ...DEFAULT_CONFIG, palettePreset: "classic", pattern, text: `DUAL-${pattern}`, dualChannel: true });
      const frame = raster(out.svg, 1400);
      expect(decodeLatticeFrame(frame.rgba, frame.width, frame.height), pattern).toMatchObject({
        text: `DUAL-${pattern}`,
      });
    }
  }, 30000);

  it("supports interstitial pocket cells across diamond, dot, octagon, star, and cross", () => {
    const base = encodeSymbol({ ...DEFAULT_CONFIG, pattern: "diamond", text: "POCKET-TEST", cellScale: 0.5, interstitial: false });
    const pocket = encodeSymbol({ ...DEFAULT_CONFIG, pattern: "diamond", text: "POCKET-TEST", cellScale: 0.5, interstitial: true });
    expect(pocket.usedCells).toBeGreaterThan(base.usedCells);
    expect(pocket.capacityBytes).toBeGreaterThan(base.capacityBytes);
    for (const pattern of ["diamond", "dot", "octagon", "star", "cross"] as const) {
      const out = encodeSymbol({ ...DEFAULT_CONFIG, palettePreset: "classic", pattern, text: `POCKET-${pattern}`, interstitial: true });
      const frame = raster(out.svg, 1400);
      expect(decodeLatticeFrame(frame.rgba, frame.width, frame.height), pattern).toMatchObject({
        text: `POCKET-${pattern}`,
        cells: "square",
      });
    }
  });

  it("decodes dual-channel pockets without confusing pip colour for module colour", { timeout: 30000 }, () => {
    const text = "Dual pips on pocket cells must never be read as the pocket colour, even at 16 colours.";
    for (const pattern of ["dot", "octagon", "diamond", "star", "cross"] as const) {
      const out = encodeSymbol({
        ...DEFAULT_CONFIG,
        palettePreset: "classic",
        pattern,
        field: "rect",
        colours: 16,
        ecLevel: "H",
        text,
        dualChannel: true,
        interstitial: true,
      });
      const frame = raster(out.svg, 900);
      expect(decodeSquareBarcode(frame.rgba, frame.width, frame.height), `${pattern} direct`).toMatchObject({ text });
      expect(decodeLatticeFrame(frame.rgba, frame.width, frame.height), `${pattern} scan`).toMatchObject({ text });
    }
    for (const pattern of ["dot", "diamond", "cross"] as const) {
      const out = encodeSymbol({
        ...DEFAULT_CONFIG,
        palettePreset: "classic",
        pattern,
        field: "rect",
        colours: 8,
        text: "POCKET-DUAL-DENSE",
        cellScale: 0.75,
        dualChannel: true,
        interstitial: true,
      });
      const frame = raster(out.svg, 900);
      expect(decodeLatticeFrame(frame.rgba, frame.width, frame.height), `${pattern} dense`).toMatchObject({
        text: "POCKET-DUAL-DENSE",
      });
    }
  });

  it("decodes dual-channel and interstitial pockets on shaped polygon fields across 2/4/8/16 colours", { timeout: 20000 }, () => {
    for (const colours of [2, 4, 8, 16] as const) {
      const hexDual = encodeSymbol({ ...DEFAULT_CONFIG, palettePreset: "classic", pattern: "hex", field: 8, colours, text: `SHAPED-DUAL-${colours}`, dualChannel: true });
      const hexFrame = raster(hexDual.svg, 1400);
      expect(decodeLatticeFrame(hexFrame.rgba, hexFrame.width, hexFrame.height), `hex-${colours}`).toMatchObject({
        text: `SHAPED-DUAL-${colours}`,
      });
    }
    const sqDual = encodeSymbol({ ...DEFAULT_CONFIG, palettePreset: "classic", pattern: "square", field: 6, colours: 8, text: "SHAPED-SQ-DUAL", dualChannel: true });
    const sqFrame = raster(sqDual.svg, 1400);
    expect(decodeLatticeFrame(sqFrame.rgba, sqFrame.width, sqFrame.height)).toMatchObject({ text: "SHAPED-SQ-DUAL" });

    const triDual = encodeSymbol({ ...DEFAULT_CONFIG, palettePreset: "classic", pattern: "triangle", field: 8, colours: 8, text: "SHAPED-TRI-DUAL", dualChannel: true });
    const triFrame = raster(triDual.svg, 1400);
    expect(decodeLatticeFrame(triFrame.rgba, triFrame.width, triFrame.height)).toMatchObject({ text: "SHAPED-TRI-DUAL" });

    const diamPocket = encodeSymbol({ ...DEFAULT_CONFIG, palettePreset: "classic", pattern: "diamond", field: 8, colours: 8, text: "SHAPED-IP-DIAM", interstitial: true });
    const diamFrame = raster(diamPocket.svg, 1400);
    expect(decodeLatticeFrame(diamFrame.rgba, diamFrame.width, diamFrame.height)).toMatchObject({ text: "SHAPED-IP-DIAM" });

    const rectBoth = encodeSymbol({ ...DEFAULT_CONFIG, palettePreset: "classic", pattern: "diamond", field: "rect", colours: 8, text: "BOTH-IP-DC", interstitial: true, dualChannel: true });
    const rectBothFrame = raster(rectBoth.svg, 1400);
    expect(decodeLatticeFrame(rectBothFrame.rgba, rectBothFrame.width, rectBothFrame.height)).toMatchObject({ text: "BOTH-IP-DC" });

    const shapedBoth = encodeSymbol({ ...DEFAULT_CONFIG, palettePreset: "classic", pattern: "diamond", field: 8, colours: 8, text: "SHAPED-BOTH-IP-DC", interstitial: true, dualChannel: true });
    const shapedBothFrame = raster(shapedBoth.svg, 1400);
    expect(decodeLatticeFrame(shapedBothFrame.rgba, shapedBothFrame.width, shapedBothFrame.height)).toMatchObject({ text: "SHAPED-BOTH-IP-DC" });
  });
});

describe("COSMAC palette uniqueness", () => {
  const encoders = [
    ["hex", (text: string, customPalette: readonly string[]) =>
      encodeHexBarcode(text, { colours: 2, ecLevel: "M", customPalette })],
    ["square", (text: string, customPalette: readonly string[]) =>
      encodeSquareBarcode(text, { colours: 2, ecLevel: "M", customPalette })],
    ["triangle", (text: string, customPalette: readonly string[]) =>
      encodeTriangleBarcode(text, { colours: 2, ecLevel: "M", customPalette })],
  ] as const;

  it("rejects duplicate custom palette colours in every lattice encoder", () => {
    for (const [name, encode] of encoders) {
      expect(
        () => encode("COSMAC", ["#FF0000", "#FF0000"]),
        name,
      ).toThrow(/unique/i);
      expect(
        () => encodeSymbol({
          ...DEFAULT_CONFIG,
          colours: 2,
          customPalette: ["#FF0000", "#FF0000"],
        }),
        `${name} via Studio`,
      ).toThrow(/unique/i);
    }
  });

  it("rejects case and shorthand aliases of the same custom colour", () => {
    for (const [name, encode] of encoders) {
      expect(
        () => encode("COSMAC", ["#ff0000", "#FF0000"]),
        `${name} case alias`,
      ).toThrow(/unique/i);
      expect(
        () => encode("COSMAC", ["#f00", "#FF0000"]),
        `${name} shorthand alias`,
      ).toThrow(/unique/i);
    }
  });

  it("rejects non-hex custom colours that SVG renderers can alias", () => {
    for (const [name, encode] of encoders) {
      expect(
        () => encode("COSMAC", ["red", "#00FF00"]),
        name,
      ).toThrow(/hex/i);
    }
  });

  it("canonicalises distinct custom colours before rendering", () => {
    for (const [name, encode] of encoders) {
      const barcode = encode("COSMAC", ["#f00", "#0f0"]);
      expect(barcode.palette, name).toEqual(["#FF0000", "#00FF00"]);
    }
  });

  it("falls back to the preset palette when a custom palette is invalid", () => {
    const outcome = encodeSymbolOutcome({
      ...DEFAULT_CONFIG,
      text: "COSMAC",
      colours: 2,
      customPalette: ["#FF0000", "#FF0000"],
    });
    expect(outcome.error).toMatch(/unique/i);
    expect(outcome.fallback).toBe(true);
    expect(outcome.result?.svg.length ?? 0).toBeGreaterThan(0);
  });

  it("keeps payloads differing by one character on distinct colour sequences", () => {
    const customPalette = [
      "#111111", "#14B8A6", "#F0F9FF", "#0284C7",
      "#22D3EE", "#3B82F6", "#6366F1", "#F59E0B",
    ];
    const variants = [
      (text: string) =>
        encodeHexBarcode(text, { colours: 8, ecLevel: "M", customPalette }),
      (text: string) =>
        encodeSquareBarcode(text, { colours: 8, ecLevel: "M", customPalette }),
      (text: string) =>
        encodeTriangleBarcode(text, { colours: 8, ecLevel: "M", customPalette }),
    ];
    const colours = (barcode: { symbols: Uint8Array; palette: readonly string[] }) =>
      Array.from(barcode.symbols, (symbol) => barcode.palette[symbol]).join(",");

    for (const encode of variants) {
      const a = encode("payload-A");
      const b = encode("payload-B");
      expect(Array.from(a.symbols)).not.toEqual(Array.from(b.symbols));
      expect(colours(a)).not.toBe(colours(b));
      expect(a.palette.every((colour) => /^#[0-9A-F]{6}$/.test(colour))).toBe(true);
    }
  });
});

describe("COSMAC standard versions", () => {
  it("guarantees a capacity floor per version", () => {
    const floors = [37, 109, 205];
    for (const version of [1, 2, 3] as const) {
      for (const geometry of ["hex", "triangle", "square"] as const) {
        const row = versionCapacities(geometry, 8).find((entry) => entry.version === version);
        expect(row, `${geometry} v${version}`).toBeDefined();
        expect(row!.bytes.M, `${geometry} v${version}`).toBeGreaterThanOrEqual(floors[version - 1]);
      }
    }
  });

  it("pins fixed versions across every module geometry", () => {
    const geometries = [
      ["hex", "hex"],
      ["square", "square"],
      ["triangle", "triangle"],
    ] as const;
    for (const version of [1, 2, 3] as const) {
      for (const [pattern, geometry] of geometries) {
        const expected = versionCapacities(geometry, 8).find((row) => row.version === version)!;
        const out = encodeSymbol({
          ...DEFAULT_CONFIG,
          text: "COSMAC",
          pattern,
          field: "rect",
          colours: 8,
          ecLevel: "M",
          version,
        });
        expect(out.version, `${pattern} v${version}`).toBe(version);
        expect(out.rows, `${pattern} v${version}`).toBe(expected.rows);
        expect(out.cols, `${pattern} v${version}`).toBe(expected.cols);
      }
    }
  });

  it("grows a fixed rect version grid until the payload fits", () => {
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    let seed = 123456789;
    const text = Array.from({ length: 160 }, () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return chars[seed % chars.length];
    }).join("");
    const out = encodeSymbol({ ...DEFAULT_CONFIG, text, version: 1 });
    expect(out.capacityBytes).toBeGreaterThanOrEqual(out.payloadBytes);
    expect(out.rows).toBeGreaterThan(12);
    expect(out.cols).toBeGreaterThan(22);
    const outcome = encodeSymbolOutcome({ ...DEFAULT_CONFIG, text, version: 1 });
    expect(outcome.fallback).toBe(false);
    expect(outcome.error).toBeNull();
    expect(outcome.result).not.toBeNull();
    const one = encodeSymbol({ ...DEFAULT_CONFIG, text: "x", colours: 2, ecLevel: "M", version: 1 });
    expect(one.capacityBytes).toBeGreaterThanOrEqual(1);
  });

  it("grows a shaped v1 grid until even a 1-byte payload fits", () => {
    const one = encodeSymbol({
      ...DEFAULT_CONFIG,
      text: "x",
      pattern: "hex",
      field: "circle",
      colours: 2,
      ecLevel: "M",
      version: 1,
    });
    expect(one.capacityBytes).toBeGreaterThanOrEqual(1);
    expect(one.rows).toBeGreaterThanOrEqual(18);
    const url = encodeSymbol({
      ...DEFAULT_CONFIG,
      text: "https://cosmac.dev",
      pattern: "hex",
      field: "circle",
      colours: 4,
      ecLevel: "H",
      version: 1,
    });
    expect(url.capacityBytes).toBeGreaterThanOrEqual(url.payloadBytes);
  });

  it("round-trips the standard triangle grids", { timeout: 30000 }, () => {
    for (const version of [1, 2, 3] as const) {
      const code = encodeTriangleBarcode("COSMAC", { version, colours: 8, ecLevel: "M" });
      const frame = raster(renderTriangleBarcodeSvg(code), 900);
      expect(decodeLatticeFrame(frame.rgba, frame.width, frame.height), `v${version} ${code.rows}x${code.cols}`).toMatchObject({
        text: "COSMAC",
        cells: "triangle",
      });
    }
  });
});

describe("COSMAC many-sided fields", () => {
  // 10/11/12-sided outlines used to lose their flattest vertex chevrons in
  // the contour locator (the notch probe landed on the viewfinder pip), and
  // their edge ticks merged into the bracket arms on short edges, so the
  // tick count and vertex count both came up short and no candidate matched.
  it("decodes 10, 11 and 12-sided hex and square fields", { timeout: 180000 }, () => {
    for (const field of [10, 11, 12]) {
      const hexFrame = raster(
        renderHexBarcodeSvg(encodeHexBarcode("COSMAC", { colours: 8, ecLevel: "M", field })),
        1200,
      );
      expect(decodeLatticeFrame(hexFrame.rgba, hexFrame.width, hexFrame.height), `hex field ${field}`).toMatchObject({
        text: "COSMAC",
        cells: "hex",
      });

      const sqFrame = raster(
        renderSquareBarcodeSvg(encodeSquareBarcode("COSMAC", { colours: 8, ecLevel: "M", field })),
        1200,
      );
      expect(decodeLatticeFrame(sqFrame.rgba, sqFrame.width, sqFrame.height), `square field ${field}`).toMatchObject({
        text: "COSMAC",
        cells: "square",
      });
    }
  });

  it("renders flush interlocking triangle rows with zero gap and alternating parity", () => {
    expect(GAP_RATIO).toBe(0);
    expect(isTriangleUp(0, 0)).toBe(true);
    expect(isTriangleUp(1, 0)).toBe(false);
    expect(isTriangleUp(0, 1)).toBe(false);
    expect(isTriangleUp(1, 1)).toBe(true);

    const code = encodeTriangleBarcode("COSMAC", { colours: 8, ecLevel: "M" });
    const svg = renderTriangleBarcodeSvg(code);
    const polygons = [...svg.matchAll(/<polygon points="([^"]+)"/g)].map((m) =>
      m[1].split(" ").map((pair) => pair.split(",").map(Number) as [number, number]),
    );
    expect(polygons.length).toBe(code.rows * code.cols);

    const row0Col0 = polygons[0];
    const row1Col0 = polygons[code.cols];
    const row0MaxY = Math.max(...row0Col0.map((p) => p[1]));
    const row1MinY = Math.min(...row1Col0.map((p) => p[1]));
    expect(row1MinY).toBeCloseTo(row0MaxY, 3);

    const row0BaseXs = row0Col0.filter((p) => Math.abs(p[1] - row0MaxY) < 1e-3).map((p) => p[0]);
    const row1TopXs = row1Col0.filter((p) => Math.abs(p[1] - row1MinY) < 1e-3).map((p) => p[0]);
    expect(row0BaseXs.length).toBe(2);
    expect(row1TopXs.length).toBe(2);
    expect(row1TopXs[0]).toBeCloseTo(row0BaseXs[0], 3);
    expect(row1TopXs[1]).toBeCloseTo(row0BaseXs[1], 3);
  });

  it("decodes 10 and 11-sided triangle fields", { timeout: 180000 }, () => {
    for (const field of [10, 11]) {
      const code = encodeTriangleBarcode("https://cosmac.dev", { colours: 8, ecLevel: "M", field });
      const frame = raster(renderTriangleBarcodeSvg(code), 1200);
      expect(
        decodeTriangleBarcode(frame.rgba, frame.width, frame.height),
        `triangle field ${field}`,
      ).toMatchObject({ text: "https://cosmac.dev" });
    }
  });
});
