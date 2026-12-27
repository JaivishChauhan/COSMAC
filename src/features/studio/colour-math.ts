function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "").trim();
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean.padEnd(6, "0").slice(0, 6);
  const num = Number.parseInt(full, 16);
  if (!Number.isFinite(num)) return [0, 0, 0];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function rgbToHex(rgb: readonly [number, number, number]): string {
  const toByte = (v: number) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0");
  return `#${toByte(rgb[0])}${toByte(rgb[1])}${toByte(rgb[2])}`.toUpperCase();
}

export function hexToHsv(hex: string): { h: number; s: number; v: number } {
  const [r, g, b] = hexToRgb(hex);
  const red = r / 255;
  const green = g / 255;
  const blue = b / 255;
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const delta = max - min;
  let hue = 0;

  if (delta > 0) {
    if (max === red) hue = ((green - blue) / delta) % 6;
    else if (max === green) hue = (blue - red) / delta + 2;
    else hue = (red - green) / delta + 4;
    hue = (hue * 60 + 360) % 360;
  }

  return { h: hue, s: max === 0 ? 0 : delta / max, v: max };
}

export function hsvToHex(hue: number, saturation: number, value: number): string {
  const h = ((hue % 360) + 360) % 360;
  const s = clamp(saturation, 0, 1);
  const v = clamp(value, 0, 1);
  const chroma = v * s;
  const segment = h / 60;
  const x = chroma * (1 - Math.abs((segment % 2) - 1));
  const m = v - chroma;
  let rgb: [number, number, number];

  if (segment < 1) rgb = [chroma, x, 0];
  else if (segment < 2) rgb = [x, chroma, 0];
  else if (segment < 3) rgb = [0, chroma, x];
  else if (segment < 4) rgb = [0, x, chroma];
  else if (segment < 5) rgb = [x, 0, chroma];
  else rgb = [chroma, 0, x];

  return rgbToHex([(rgb[0] + m) * 255, (rgb[1] + m) * 255, (rgb[2] + m) * 255]);
}

interface LabColour {
  readonly L: number;
  readonly a: number;
  readonly b: number;
}

const RADIANS = Math.PI / 180;
const WHITE = { x: 0.95047, y: 1, z: 1.08883 } as const;

function linearChannel(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function labCurve(value: number): number {
  return value > (6 / 29) ** 3 ? Math.cbrt(value) : value / (3 * (6 / 29) ** 2) + 4 / 29;
}

function hexToLab(hex: string): LabColour {
  const [r, g, b] = hexToRgb(hex);
  const red = linearChannel(r);
  const green = linearChannel(g);
  const blue = linearChannel(b);
  const x = 0.4124564 * red + 0.3575761 * green + 0.1804375 * blue;
  const y = 0.2126729 * red + 0.7151522 * green + 0.072175 * blue;
  const z = 0.0193339 * red + 0.119192 * green + 0.9503041 * blue;
  const fx = labCurve(x / WHITE.x);
  const fy = labCurve(y / WHITE.y);
  const fz = labCurve(z / WHITE.z);
  return { L: 116 * fy - 16, a: 500 * (fx - fy), b: 200 * (fy - fz) };
}

function hueDegrees(a: number, b: number): number {
  if (a === 0 && b === 0) return 0;
  return ((Math.atan2(b, a) / RADIANS) + 360) % 360;
}

function labDeltaE(first: LabColour, second: LabColour): number {
  const c1 = Math.hypot(first.a, first.b);
  const c2 = Math.hypot(second.a, second.b);
  const cBar = (c1 + c2) / 2;
  const cBar7 = cBar ** 7;
  const g = 0.5 * (1 - Math.sqrt(cBar7 / (cBar7 + 25 ** 7)));
  const a1 = first.a * (1 + g);
  const a2 = second.a * (1 + g);
  const c1p = Math.hypot(a1, first.b);
  const c2p = Math.hypot(a2, second.b);
  const h1 = hueDegrees(a1, first.b);
  const h2 = hueDegrees(a2, second.b);
  const deltaL = second.L - first.L;
  const deltaC = c2p - c1p;
  let deltaHue = 0;
  if (c1p * c2p !== 0) {
    deltaHue = h2 - h1;
    if (deltaHue > 180) deltaHue -= 360;
    else if (deltaHue < -180) deltaHue += 360;
  }
  const deltaH = 2 * Math.sqrt(c1p * c2p) * Math.sin((deltaHue * RADIANS) / 2);
  const lBar = (first.L + second.L) / 2;
  const cBarP = (c1p + c2p) / 2;
  let hBar = 0;
  if (c1p * c2p === 0) hBar = h1 + h2;
  else if (Math.abs(h1 - h2) <= 180) hBar = (h1 + h2) / 2;
  else if (h1 + h2 < 360) hBar = (h1 + h2 + 360) / 2;
  else hBar = (h1 + h2 - 360) / 2;
  const t =
    1 -
    0.17 * Math.cos((hBar - 30) * RADIANS) +
    0.24 * Math.cos(2 * hBar * RADIANS) +
    0.32 * Math.cos((3 * hBar + 6) * RADIANS) -
    0.2 * Math.cos((4 * hBar - 63) * RADIANS);
  const deltaTheta = 30 * Math.exp(-(((hBar - 275) / 25) ** 2));
  const cBarP7 = cBarP ** 7;
  const rc = 2 * Math.sqrt(cBarP7 / (cBarP7 + 25 ** 7));
  const sl = 1 + (0.015 * (lBar - 50) ** 2) / Math.sqrt(20 + (lBar - 50) ** 2);
  const sc = 1 + 0.045 * cBarP;
  const sh = 1 + 0.015 * cBarP * t;
  const rt = -Math.sin(2 * deltaTheta * RADIANS) * rc;
  return Math.sqrt(
    (deltaL / sl) ** 2 +
      (deltaC / sc) ** 2 +
      (deltaH / sh) ** 2 +
      rt * (deltaC / sc) * (deltaH / sh),
  );
}

/** Perceptual gap below which same-family slots merge under camera white balance. */
export const SCAN_SAFE_DELTA_E = 15;

export function deltaE00(a: string, b: string): number {
  return labDeltaE(hexToLab(a), hexToLab(b));
}

export interface ColourClash {
  readonly colour: string;
  readonly deltaE: number;
}

export function nearestClash(
  colour: string,
  others: readonly string[],
): ColourClash | null {
  let best: ColourClash | null = null;
  for (const other of others) {
    const distance = deltaE00(colour, other);
    if (!best || distance < best.deltaE) best = { colour: other, deltaE: distance };
  }
  return best;
}

/**
 * Nearest scannable shade of the same hue: saturation and value move, hue does
 * not, so a brand family keeps its character while gaining lightness separation.
 */
export function nearestSafeColour(
  colour: string,
  others: readonly string[],
  minDeltaE = SCAN_SAFE_DELTA_E,
): string | null {
  if (others.length === 0) return colour;
  const current = nearestClash(colour, others);
  if (current && current.deltaE >= minDeltaE) return colour;
  const { h, s } = hexToHsv(colour);
  const saturations =
    s < 0.05 ? [0] : Array.from({ length: 21 }, (_, index) => index * 0.05);
  let best: { hex: string; deltaE: number } | null = null;
  for (const saturation of saturations) {
    for (let value = 0.05; value <= 1.0001; value += 0.05) {
      const candidate = hsvToHex(h, saturation, value);
      if (candidate === colour.toUpperCase()) continue;
      const gap = nearestClash(candidate, others)?.deltaE ?? Infinity;
      if (gap < minDeltaE - 1e-9) continue;
      const distance = deltaE00(candidate, colour);
      if (!best || distance < best.deltaE) best = { hex: candidate, deltaE: distance };
    }
  }
  return best?.hex ?? null;
}
