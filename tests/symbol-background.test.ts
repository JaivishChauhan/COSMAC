import { Resvg } from "@resvg/resvg-js";
import { describe, expect, it } from "vitest";
import { encodeTriangleBarcode, renderTriangleBarcodeSvg } from "@/core/shared/triangle";
import { encodeHexBarcode, renderHexBarcodeSvg } from "@/core/shared/hex";
import { encodeSquareBarcode, renderSquareBarcodeSvg } from "@/core/shared/square";

const TEXT = "COSMAC-BG";
const BACKGROUND = "#14141c";
const BACKGROUND_RGB = [0x14, 0x14, 0x1c] as const;

function parseEmitted(svg: string) {
  const open = svg.match(/^<svg\b[^>]*>/)![0];
  const viewBox = open
    .match(/viewBox="([^"]*)"/)![1]
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  const size = {
    width: Number(open.match(/\swidth="([^"]*)"/)?.[1]),
    height: Number(open.match(/\sheight="([^"]*)"/)?.[1]),
  };
  const first = svg.slice(open.length).match(/^<(rect|path)\b[^>]*\/?>/)?.[0] ?? "";
  const attr = (name: string) => first.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
  return {
    viewBox,
    size,
    first,
    fill: attr("fill"),
    x: Number(attr("x")),
    y: Number(attr("y")),
    width: Number(attr("width")),
    height: Number(attr("height")),
  };
}

function expectFullBackground(svg: string, pixelSize: number) {
  const emitted = parseEmitted(svg);
  const [vx, vy, vw, vh] = emitted.viewBox;
  expect(emitted.first, "first node is the background rect").toContain('data-qrafix-background="true"');
  expect(emitted.first.startsWith("<rect")).toBe(true);
  expect(emitted.fill).toBe(BACKGROUND);
  expect(emitted.x).toBeCloseTo(vx, 3);
  expect(emitted.y).toBeCloseTo(vy, 3);
  expect(emitted.width).toBeCloseTo(vw, 3);
  expect(emitted.height).toBeCloseTo(vh, 3);
  expect(emitted.size.width).toBe(pixelSize);
  expect(emitted.size.height).toBeCloseTo((pixelSize * vh) / vw, 2);
}

function expectFrameBackground(svg: string, pixelSize: number) {
  const emitted = parseEmitted(svg);
  const [, , vw, vh] = emitted.viewBox;
  expect(emitted.first, "first node is the shaped background path").toContain(
    'data-qrafix-background="true"',
  );
  expect(emitted.first.startsWith("<path")).toBe(true);
  expect(emitted.fill).toBe(BACKGROUND);
  expect(svg).not.toMatch(/<rect\b[^>]*data-qrafix-background="true"/);
  expect(emitted.size.width).toBe(pixelSize);
  expect(emitted.size.height).toBeCloseTo((pixelSize * vh) / vw, 2);

  const rendered = new Resvg(svg, { fitTo: { mode: "width", value: 300 } }).render();
  const { pixels, width, height } = rendered;
  const alphaAt = (x: number, y: number) => pixels[(y * width + x) * 4 + 3];
  expect(alphaAt(0, 0), "top-left corner is transparent").toBe(0);
  expect(alphaAt(width - 1, 0), "top-right corner is transparent").toBe(0);
  expect(alphaAt(0, height - 1), "bottom-left corner is transparent").toBe(0);
  expect(alphaAt(width - 1, height - 1), "bottom-right corner is transparent").toBe(0);

  let platePixels = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (
      pixels[i + 3] === 255 &&
      pixels[i] === BACKGROUND_RGB[0] &&
      pixels[i + 1] === BACKGROUND_RGB[1] &&
      pixels[i + 2] === BACKGROUND_RGB[2]
    ) {
      platePixels++;
    }
  }
  expect(platePixels, "shape frame is filled with the background colour").toBeGreaterThan(
    width * height * 0.05,
  );
}

const square = () =>
  renderSquareBarcodeSvg(encodeSquareBarcode(TEXT, { colours: 8, ecLevel: "M", field: "rect" }), {
    pixelSize: 600,
    background: BACKGROUND,
  });

describe("symbol background plate", () => {
  it("paints the full canvas behind rectangular fields", () => {
    const triangle = renderTriangleBarcodeSvg(
      encodeTriangleBarcode(TEXT, { colours: 8, ecLevel: "M", field: "rect" }),
      { pixelSize: 600, background: BACKGROUND },
    );
    const hexRect = renderHexBarcodeSvg(
      encodeHexBarcode(TEXT, { colours: 8, ecLevel: "M", field: "rect" }),
      { pixelSize: 600, background: BACKGROUND },
    );
    expectFullBackground(square(), 600);
    expectFullBackground(hexRect, 600);
    expectFullBackground(triangle, 600);
  });

  it("limits shaped fields to the shape frame instead of a square", () => {
    for (const field of [6, 5, "circle"] as const) {
      const hex = renderHexBarcodeSvg(
        encodeHexBarcode(TEXT, { colours: 8, ecLevel: "M", field }),
        { pixelSize: 600, background: BACKGROUND },
      );
      expectFrameBackground(hex, 600);
    }
    for (const field of [6, "circle"] as const) {
      const squareShaped = renderSquareBarcodeSvg(
        encodeSquareBarcode(TEXT, { colours: 8, ecLevel: "M", field }),
        { pixelSize: 600, background: BACKGROUND },
      );
      expectFrameBackground(squareShaped, 600);
    }
    const triangleShaped = renderTriangleBarcodeSvg(
      encodeTriangleBarcode(TEXT, { colours: 8, ecLevel: "M", field: 5 }),
      { pixelSize: 600, background: BACKGROUND },
    );
    expectFrameBackground(triangleShaped, 600);
  }, 60000);

  it("keeps the circle field backdrop round instead of hexagonal", () => {
    for (const [label, svg] of [
      ["hex", renderHexBarcodeSvg(encodeHexBarcode(TEXT, { colours: 8, ecLevel: "M", field: "circle" }), { pixelSize: 600, background: BACKGROUND })],
      ["square", renderSquareBarcodeSvg(encodeSquareBarcode(TEXT, { colours: 8, ecLevel: "M", field: "circle" }), { pixelSize: 600, background: BACKGROUND })],
    ] as const) {
      const d = svg
        .match(/<path d="([^"]*)"[^>]*data-qrafix-background="true"/)![1]
        .trim();
      expect(d.match(/M/g)?.length, `${label}: single backdrop contour`).toBe(1);
      const points = [...d.matchAll(/([-\d.]+),([-\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
      expect(points.length, `${label}: circle backdrop keeps its round polygon`).toBeGreaterThanOrEqual(36);
      const xs = points.map(([x]) => x);
      const ys = points.map(([, y]) => y);
      const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
      const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
      const rx = (Math.max(...xs) - Math.min(...xs)) / 2;
      const ry = (Math.max(...ys) - Math.min(...ys)) / 2;
      const radii = points.map(([x, y]) => Math.hypot((x - cx) / rx, (y - cy) / ry));
      expect(Math.max(...radii) / Math.min(...radii), `${label}: backdrop stays circular`).toBeLessThan(1.02);
    }
  });

  it("paints the full canvas behind a themed plate", () => {
    const code = encodeSquareBarcode(TEXT, { colours: 8, ecLevel: "M", field: "rect" });
    const plate = {
      path: "M0,0L100,0L100,100L0,100Z",
      viewBox: { x: 0, y: 0, width: 100, height: 100 },
    };
    expectFullBackground(renderSquareBarcodeSvg(code, { pixelSize: 600, background: BACKGROUND, plate }), 600);
    expectFullBackground(
      renderSquareBarcodeSvg(code, {
        pixelSize: 600,
        background: BACKGROUND,
        plate: { ...plate, safeBox: { cx: 50, cy: 50, halfSize: 30 } },
      }),
      600,
    );
  });

  it("keeps the finder and timing ring inside the shaped canvas", () => {
    const svg = renderHexBarcodeSvg(encodeHexBarcode(TEXT, { colours: 8, ecLevel: "M", field: 6 }), {
      pixelSize: 600,
      background: BACKGROUND,
    });
    const rendered = new Resvg(svg, { fitTo: { mode: "width", value: 600 } }).render();
    const pixels = new Uint8ClampedArray(rendered.pixels);
    const plate = BACKGROUND_RGB;
    let minX = rendered.width;
    let minY = rendered.height;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < rendered.height; y++) {
      for (let x = 0; x < rendered.width; x++) {
        const i = (y * rendered.width + x) * 4;
        const ink =
          pixels[i + 3] > 8 &&
          (Math.abs(pixels[i] - plate[0]) > 8 ||
            Math.abs(pixels[i + 1] - plate[1]) > 8 ||
            Math.abs(pixels[i + 2] - plate[2]) > 8);
        if (!ink) continue;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
    expect(maxX).toBeGreaterThan(minX);
    expect(maxY).toBeGreaterThan(minY);
    expect(minX).toBeGreaterThan(1);
    expect(minY).toBeGreaterThan(1);
    expect(maxX).toBeLessThan(rendered.width - 2);
    expect(maxY).toBeLessThan(rendered.height - 2);
  });
});
