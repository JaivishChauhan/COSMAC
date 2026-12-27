import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Resvg } from "@resvg/resvg-js";
import { describe, expect, it } from "vitest";
import { encodeTriangleBarcode, renderTriangleBarcodeSvg } from "@/core/shared/triangle";
import { encodeHexBarcode, renderHexBarcodeSvg } from "@/core/shared/hex";
import { encodeSquareBarcode, renderSquareBarcodeSvg } from "@/core/shared/square";
import { decodeLatticeFrame } from "@/core/decoder/scan";
import { VERSION_GRIDS } from "@/core/shared/versions";
import { versionCapacities } from "@/features/studio/cosmac";

function raster(svg: string, width: number) {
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

function decodeSvg(svg: string) {
  const frame = raster(svg, 1200);
  return decodeLatticeFrame(frame.rgba, frame.width, frame.height);
}

function groupFills(svg: string, marker: string): string[] {
  const match = svg.match(new RegExp(`${marker}="true">([\\s\\S]*?)</g>`));
  expect(match, `group ${marker} present`).not.toBeNull();
  return [...match![1].matchAll(/fill="([^"]+)"/g)].map((m) => m[1]);
}

describe("dotless finder layout with expanded modules", () => {
  it("renders corner finders with no pip colour", () => {
    const svg = renderSquareBarcodeSvg(encodeSquareBarcode("NO-PIP", { colours: 8, ecLevel: "M" }), {
      pixelSize: 1200,
    });
    expect([...new Set(groupFills(svg, "data-qrafix-lattice-finders"))]).toEqual(["#000000"]);
  });

  it("renders shaped vertex viewfinders with no pip", () => {
    const svg = renderHexBarcodeSvg(
      encodeHexBarcode("NO-PIP-SHAPED", { colours: 8, ecLevel: "M", field: 8 }),
      { pixelSize: 1200 },
    );
    const group = svg.match(/data-cosmac-vertex-viewfinders="true">([\s\S]*?)<\/g>/)![1];
    expect(group).not.toContain("<circle");
    expect(group).not.toContain("<rect");
  });

  it("round-trips rect hex, square, and triangle symbols in the dotless layout", { timeout: 15000 }, () => {
    expect(
      decodeSvg(
        renderHexBarcodeSvg(encodeHexBarcode("DOTLESS-HEX", { colours: 8, ecLevel: "M", field: "rect" }), {
          pixelSize: 1200,
        }),
      ),
    ).toMatchObject({ text: "DOTLESS-HEX", cells: "hex" });
    expect(
      decodeSvg(
        renderSquareBarcodeSvg(encodeSquareBarcode("DOTLESS-SQUARE", { colours: 8, ecLevel: "M" }), {
          pixelSize: 1200,
        }),
      ),
    ).toMatchObject({ text: "DOTLESS-SQUARE", cells: "square" });
    expect(
      decodeSvg(
        renderTriangleBarcodeSvg(encodeTriangleBarcode("DOTLESS-TRI", { colours: 8, ecLevel: "M" }), {
          pixelSize: 1200,
        }),
      ),
    ).toMatchObject({ text: "DOTLESS-TRI", cells: "triangle" });
  });

  it("round-trips shaped fields in the dotless layout", () => {
    expect(
      decodeSvg(
        renderHexBarcodeSvg(encodeHexBarcode("DOTLESS-OCT", { colours: 8, ecLevel: "M", field: 8 }), {
          pixelSize: 1200,
        }),
      ),
    ).toMatchObject({ text: "DOTLESS-OCT", cells: "hex" });
    expect(
      decodeSvg(
        renderHexBarcodeSvg(encodeHexBarcode("DOTLESS-DECA", { colours: 8, ecLevel: "M", field: 10 }), {
          pixelSize: 1200,
        }),
      ),
    ).toMatchObject({ text: "DOTLESS-DECA", cells: "hex" });
  });

  it("still decodes legacy finder-dot fixtures", () => {
    const cases = [
      ["legacy-square-rect.svg", "LEGACY-SQUARE", "square"],
      ["legacy-hex-rect.svg", "LEGACY-HEX", "hex"],
      ["legacy-triangle-rect.svg", "LEGACY-TRI", "triangle"],
      ["legacy-hex-octagon.svg", "LEGACY-OCT", "hex"],
    ] as const;
    for (const [file, text, cells] of cases) {
      const svg = readFileSync(join(__dirname, "fixtures", file), "utf8");
      expect(decodeSvg(svg), file).toMatchObject({ text, cells });
    }
  });

  it("adds a module ring to every version grid and raises capacity floors", () => {
    expect(VERSION_GRIDS.square[0]).toMatchObject({ rows: 12, cols: 22 });
    expect(VERSION_GRIDS.hex[2]).toMatchObject({ rows: 20, cols: 38 });
    expect(VERSION_GRIDS.triangle[0]).toMatchObject({ rows: 10, cols: 34 });
    const floors = [37, 109, 205];
    for (let v = 0; v < 3; v++) {
      const minBytes = Math.min(
        ...(["hex", "square", "triangle"] as const).map(
          (geometry) => versionCapacities(geometry, 8, "rect")[v].bytes.M,
        ),
      );
      expect(minBytes, `version ${v + 1} M floor`).toBeGreaterThan(floors[v]);
    }
  });
});
