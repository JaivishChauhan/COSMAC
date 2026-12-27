import { Resvg } from "@resvg/resvg-js";
import { describe, expect, it } from "vitest";
import { estimateCellWidthFromBarStarts } from "@/core/shared/lattice";
import { decodeLatticeFrame } from "@/core/decoder/scan";
import {
  ALL_DECODER_PALETTES,
  DEFAULT_CONFIG,
  MODULE_PATTERNS,
  buildSinglePagePdfFromFlateRgb,
  decodeCosmacPdfBytes,
  encodeSymbol,
  paletteFor,
  type ModulePattern,
} from "@/features/studio/cosmac";

interface Frame {
  readonly rgba: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

function raster(svg: string, width = 960): Frame {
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

async function deflate(bytes: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([new Uint8Array(bytes)])
    .stream()
    .pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const POCKET_PATTERNS = new Set<ModulePattern>(["dot", "octagon", "diamond", "star", "cross"]);

describe("End-to-end decode coverage", () => {
  it("decodes dual-channel symbols with non-classic palettes when palette is supplied", { timeout: 30000 }, () => {
    for (const palettePreset of ["pastel", "ocean", "neon"] as const) {
      for (const pattern of ["hex", "square", "triangle"] as const) {
        const config = {
          ...DEFAULT_CONFIG,
          pattern,
          colours: 8 as const,
          palettePreset,
          dualChannel: true,
          text: `DC-${palettePreset}-${pattern}`,
        };
        const { svg } = encodeSymbol(config);
        const frame = raster(svg, 1100);
        const palette = paletteFor(config);
        expect(
          decodeLatticeFrame(frame.rgba, frame.width, frame.height, { palette, rotations: false }),
          `${palettePreset} ${pattern} dual`,
        ).toMatchObject({ text: config.text, colours: 8 });
      }
    }
  });

  it("decodes all 9 dot patterns across 2/4/8/16 colours and extra density options", { timeout: 60000 }, () => {
    for (const { id: pattern } of MODULE_PATTERNS) {
      for (const colours of [2, 4, 8, 16] as const) {
        const dualConfig = {
          ...DEFAULT_CONFIG,
          palettePreset: "classic" as const,
          pattern,
          colours,
          dualChannel: true,
          text: `MATRIX-${pattern}-${colours}-DC`,
        };
        const dualFrame = raster(encodeSymbol(dualConfig).svg, 1000);
        expect(
          decodeLatticeFrame(dualFrame.rgba, dualFrame.width, dualFrame.height, { rotations: false }),
          `${pattern} ${colours} dual`,
        ).toMatchObject({ text: dualConfig.text, colours });

        if (POCKET_PATTERNS.has(pattern)) {
          const bothConfig = {
            ...DEFAULT_CONFIG,
            palettePreset: "classic" as const,
            pattern,
            colours,
            ecLevel: "H" as const,
            dualChannel: true,
            interstitial: true,
            text: `MATRIX-${pattern}-${colours}-BOTH`,
          };
          const bothFrame = raster(encodeSymbol(bothConfig).svg, 1000);
          expect(
            decodeLatticeFrame(bothFrame.rgba, bothFrame.width, bothFrame.height, { rotations: false }),
            `${pattern} ${colours} dual+pockets`,
          ).toMatchObject({ text: bothConfig.text, colours });
        }
      }
    }
  });

  it("decodes preset palettes via fallbackPalettes without breaking strict default scans", { timeout: 30000 }, () => {
    for (const palettePreset of ["pastel", "ocean", "cyber"] as const) {
      const config = {
        ...DEFAULT_CONFIG,
        colours: 8 as const,
        palettePreset,
        text: `AUTO-${palettePreset}`,
      };
      const frame = raster(encodeSymbol(config).svg, 1000);
      expect(
        decodeLatticeFrame(frame.rgba, frame.width, frame.height, {
          fallbackPalettes: ALL_DECODER_PALETTES,
          rotations: false,
        }),
        `${palettePreset} with fallbackPalettes`,
      ).toMatchObject({ text: config.text, colours: 8 });
      expect(
        decodeLatticeFrame(frame.rgba, frame.width, frame.height, { rotations: false }),
        `${palettePreset} strict default`,
      ).toBeNull();
    }
  });

  it("round-trips a COSMAC FlateDecode PDF export back into a decoded payload", { timeout: 30000 }, async () => {
    const config = {
      ...DEFAULT_CONFIG,
      pattern: "hex" as const,
      colours: 8 as const,
      palettePreset: "pastel" as const,
      dualChannel: true,
      text: "PDF-ROUND-TRIP-2026",
    };
    const { svg } = encodeSymbol(config);
    const frame = raster(svg, 900);
    const pixelCount = frame.width * frame.height;
    const rgb = new Uint8Array(pixelCount * 3);
    const alpha = new Uint8Array(pixelCount);
    for (let i = 0; i < pixelCount; i++) {
      rgb[i * 3] = frame.rgba[i * 4];
      rgb[i * 3 + 1] = frame.rgba[i * 4 + 1];
      rgb[i * 3 + 2] = frame.rgba[i * 4 + 2];
      alpha[i] = frame.rgba[i * 4 + 3];
    }
    const [rgbDeflated, alphaDeflated] = await Promise.all([deflate(rgb), deflate(alpha)]);
    const pdfBytes = buildSinglePagePdfFromFlateRgb(rgbDeflated, alphaDeflated, frame.width, frame.height);
    const decodedFrame = await decodeCosmacPdfBytes(pdfBytes);
    expect(decodedFrame.width).toBe(frame.width);
    expect(decodedFrame.height).toBe(frame.height);
    expect(
      decodeLatticeFrame(decodedFrame.rgba, decodedFrame.width, decodedFrame.height, {
        fallbackPalettes: ALL_DECODER_PALETTES,
        rotations: false,
      }),
    ).toMatchObject({ text: config.text, colours: 8 });
  });

  it("estimates sub-pixel cell width across integer-rounded timing bars and rejects outliers", () => {
    const starts: number[] = [];
    for (let i = 0; i < 47; i++) starts.push(Math.round(33 + i * 27.141 * 2));
    starts.push(starts[starts.length - 1] + 190); // simulate missing bars outlier
    const cellW = estimateCellWidthFromBarStarts(starts);
    expect(cellW).toBeCloseTo(27.141, 1);
  });

  it("raster-decodes max-payload 128-col symbols end to end", { timeout: 60000 }, () => {
    const makeIncompressible = (len: number): string => {
      let state = 0x12345678;
      const out: string[] = [];
      for (let i = 0; i < len; i++) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        out.push(String.fromCharCode(33 + (state % 94)));
      }
      return out.join("");
    };

    const cases = [
      {
        name: "hex 16c single 7590B",
        text: makeIncompressible(7590),
        config: { pattern: "hex" as const, field: "rect" as const, colours: 16 as const, ecLevel: "L" as const, dualChannel: false },
        width: 2048,
      },
      {
        name: "hex 16c dual 9494B",
        text: makeIncompressible(9494),
        config: { pattern: "hex" as const, field: "rect" as const, colours: 16 as const, ecLevel: "L" as const, dualChannel: true },
        width: 2600,
      },
      {
        name: "dot 16c dual+pockets 11762B",
        text: makeIncompressible(11762),
        config: { pattern: "dot" as const, field: "rect" as const, colours: 16 as const, ecLevel: "L" as const, dualChannel: true, interstitial: true },
        width: 2600,
      },
    ];

    for (const entry of cases) {
      const encoded = encodeSymbol({ ...DEFAULT_CONFIG, palettePreset: "classic", ...entry.config, text: entry.text });
      const frame = raster(encoded.svg, entry.width);
      expect(
        decodeLatticeFrame(frame.rgba, frame.width, frame.height, { rotations: false }),
        entry.name,
      ).toMatchObject({ text: entry.text, colours: 16 });
    }
  });
});
