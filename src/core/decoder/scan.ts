import { decodeTriangleBarcode } from '../shared/triangle';
import { decodeHexBarcode } from '../shared/hex';
import { decodeSquareBarcode } from '../shared/square';
import { locateFrame, withBlindPaletteFallback, withFrameCache, withPaletteOverride, type CornerPoint, type LatticeColours } from '../shared/lattice';

export interface LatticeScanHit {
  readonly text: string;
  readonly cells: 'triangle' | 'hex' | 'square';
  readonly colours: LatticeColours;
}

export interface LatticeScanOptions {
  /** Retry quarter turns for static images. Live camera frames pass `false`. */
  readonly rotations?: boolean;
  /** Palette the symbol was printed with; without it the reference palette is assumed. */
  readonly palette?: readonly string[];
  /**
   * Additional palettes to try inside the same frame cache when `palette` is
   * omitted and the reference palette misses. Keeps `decodeLatticeFrame(rgba, w, h)`
   * strict when callers pass no fallback list.
   */
  readonly fallbackPalettes?: readonly (readonly string[])[];
}

type Decoder = (
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
) => { readonly text: string; readonly colours: LatticeColours } | null;

const DECODERS: readonly {
  readonly cells: LatticeScanHit['cells'];
  readonly decode: Decoder;
}[] = [
  { cells: 'hex', decode: decodeHexBarcode },
  { cells: 'square', decode: decodeSquareBarcode },
  { cells: 'triangle', decode: decodeTriangleBarcode },
];

function attempt(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  palette?: readonly string[],
  fallbackPalettes?: readonly (readonly string[])[],
  fastOnly = false,
  allowBlindPalette = false,
): LatticeScanHit | null {
  return withFrameCache(rgba, () => {
    const runDecoders = (): LatticeScanHit | null => {
      for (const { cells, decode } of DECODERS) {
        const hit = decode(rgba, width, height);
        if (hit) return { text: hit.text, cells, colours: hit.colours };
      }
      return null;
    };
    const runWithFallbacks = (fastPass: boolean): LatticeScanHit | null =>
      withFrameCache(
        rgba,
        () => {
          if (palette || !fallbackPalettes?.length) {
            return withPaletteOverride(palette, runDecoders);
          }
          // Try the default fallback palette (cmyk) before classic so default
          // Studio exports skip an extra full-geometry miss pass.
          const firstFallback = withPaletteOverride(fallbackPalettes[0], runDecoders, true);
          if (firstFallback) return firstFallback;
          const classic = withPaletteOverride(undefined, runDecoders);
          if (classic) return classic;
          for (let i = 1; i < fallbackPalettes.length; i++) {
            const hit = withPaletteOverride(fallbackPalettes[i], runDecoders, true);
            if (hit) return hit;
          }
          return null;
        },
        fastPass,
      );
    // Stage 1: coarse locator + header-first direct decode across all geometries and palettes.
    const fastHit = runWithFallbacks(true);
    if (fastHit || fastOnly) return fastHit;
    // Stage 1.5: blind canonical k-means++ recovery (~3ms) before expensive
    // Stage 2 full-res preset/adaptive/grey/tone retries (~2.3s on a miss).
    // Only run when fallbackPalettes are supplied so strict default scans stay strict.
    if (allowBlindPalette && fallbackPalettes?.length) {
      const blindHit = withFrameCache(
        rgba,
        () => withBlindPaletteFallback(runDecoders),
        false,
      );
      if (blindHit) return blindHit;
    }
    // Stage 2: exact full-res fallback (strict/contrast ink, adaptive/grey/tone, frameless retries).
    return runWithFallbacks(false);
  });
}

function rotateQuarterTurn(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  turns: 1 | -1 | 2,
): { rgba: Uint8ClampedArray; width: number; height: number } {
  const out = new Uint8ClampedArray(rgba.length);
  const turnedWidth = turns === 2 ? width : height;
  const turnedHeight = turns === 2 ? height : width;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const src = (y * width + x) * 4;
      const tx = turns === 2 ? width - 1 - x : turns === 1 ? height - 1 - y : y;
      const ty = turns === 2 ? height - 1 - y : turns === 1 ? x : width - 1 - x;
      const dst = (ty * turnedWidth + tx) * 4;
      out[dst] = rgba[src];
      out[dst + 1] = rgba[src + 1];
      out[dst + 2] = rgba[src + 2];
      out[dst + 3] = rgba[src + 3];
    }
  }
  return { rgba: out, width: turnedWidth, height: turnedHeight };
}

/** In-plane camera tilt the grid search accepts, in degrees either way. */
const SKEW_LIMIT = 20;
const SKEW_TARGET_WIDTH = 240;
/**
 * Offsets tried around the estimated tilt, in degrees. The estimate is only
 * good to about half a degree, and half a degree is enough to sample the wrong
 * part of a cell, so the neighbours are attempted before giving up.
 */
const SKEW_RETRY_OFFSETS = [0, 0.5, -0.5, 1, -1];

/** Box-averaged luma at roughly `SKEW_TARGET_WIDTH` so cells blur into tone. */
function coarseLuma(rgba: Uint8ClampedArray, width: number, height: number): {
  luma: Float32Array;
  width: number;
  height: number;
  minLuma: number;
  maxLuma: number;
} {
  const step = Math.max(1, Math.round(Math.max(width, height) / SKEW_TARGET_WIDTH));
  const wide = Math.floor(width / step);
  const high = Math.floor(height / step);
  const luma = new Float32Array(wide * high);
  let minLuma = 255;
  let maxLuma = 0;
  for (let y = 0; y < high; y++) {
    for (let x = 0; x < wide; x++) {
      const i = (y * step * width + x * step) * 4;
      const val = (rgba[i] * 77 + rgba[i + 1] * 150 + rgba[i + 2] * 29) >> 8;
      luma[y * wide + x] = val;
      if (val < minLuma) minLuma = val;
      if (val > maxLuma) maxLuma = val;
    }
  }
  return { luma, width: wide, height: high, minLuma, maxLuma };
}

/**
 * Finds the tilt that makes the timing strip and lattice rows line up. Every
 * symbol carries that strip, so its row is the sharpest horizontal edge in the
 * frame; projecting at each candidate angle peaks where the strip is level.
 * A coarse sweep locates the peak, then a fine sweep pins it to a tenth of a
 * degree: half a degree is already enough to sample the wrong part of a cell.
 */
function skewCorrection(rgba: Uint8ClampedArray, width: number, height: number): number {
  const coarse = coarseLuma(rgba, width, height);
  if (coarse.maxLuma - coarse.minLuma < 40) return 0;
  const luma = coarse.luma;
  const wide = coarse.width;
  const high = coarse.height;
  if (wide < 16 || high < 16) return 0;

  const sample = (x: number, y: number) => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    if (x0 < 0 || y0 < 0 || x0 >= wide - 1 || y0 >= high - 1) return -1;
    const fx = x - x0;
    const fy = y - y0;
    const a = luma[y0 * wide + x0];
    const b = luma[y0 * wide + x0 + 1];
    const c = luma[(y0 + 1) * wide + x0];
    const d = luma[(y0 + 1) * wide + x0 + 1];
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };

  const cx = wide / 2;
  const cy = high / 2;
  const profile = new Float64Array(high);
  const scoreAt = (degrees: number) => {
    const radians = (degrees * Math.PI) / 180;
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    for (let y = 0; y < high; y++) {
      let energy = 0;
      for (let x = 1; x < wide - 1; x++) {
        const dx = x - cx;
        const dy = y - cy;
        const left = sample(cx + dx * cos + dy * sin - 1, cy - dx * sin + dy * cos);
        const right = sample(cx + dx * cos + dy * sin + 1, cy - dx * sin + dy * cos);
        if (left < 0 || right < 0) continue;
        energy += Math.abs(right - left);
      }
      profile[y] = energy;
    }
    let peak = 0;
    for (let y = 1; y < high; y++) if (profile[y] > profile[peak]) peak = y;
    return profile[peak];
  };

  let bestAngle = 0;
  let bestScore = 0;
  for (let degrees = -SKEW_LIMIT; degrees <= SKEW_LIMIT; degrees += 2) {
    const score = scoreAt(degrees);
    if (score > bestScore) {
      bestScore = score;
      bestAngle = degrees;
    }
  }
  const coarseBest = bestAngle;
  for (let step = -20; step <= 20; step++) {
    const degrees = coarseBest + step / 10;
    if (Math.abs(degrees) > SKEW_LIMIT) continue;
    const score = scoreAt(degrees);
    if (score > bestScore) {
      bestScore = score;
      bestAngle = degrees;
    }
  }
  return bestAngle;
}

function rotateFrame(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  degrees: number,
): { rgba: Uint8ClampedArray; width: number; height: number } {
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const outWidth = Math.ceil(width * Math.abs(cos) + height * Math.abs(sin));
  const outHeight = Math.ceil(width * Math.abs(sin) + height * Math.abs(cos));
  const out = new Uint8ClampedArray(outWidth * outHeight * 4);
  const cx = width / 2;
  const cy = height / 2;
  const outCx = outWidth / 2;
  const outCy = outHeight / 2;
  for (let y = 0; y < outHeight; y++) {
    for (let x = 0; x < outWidth; x++) {
      const dx = x - outCx;
      const dy = y - outCy;
      const fx = cx + dx * cos + dy * sin;
      const fy = cy - dx * sin + dy * cos;
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const d = (y * outWidth + x) * 4;
      if (x0 < 0 || y0 < 0 || x0 >= width - 1 || y0 >= height - 1) {
        out[d] = 255;
        out[d + 1] = 255;
        out[d + 2] = 255;
        out[d + 3] = 255;
        continue;
      }
      const tx = fx - x0;
      const ty = fy - y0;
      for (let c = 0; c < 3; c++) {
        const a = rgba[(y0 * width + x0) * 4 + c];
        const b = rgba[(y0 * width + x0 + 1) * 4 + c];
        const e = rgba[((y0 + 1) * width + x0) * 4 + c];
        const f = rgba[((y0 + 1) * width + x0 + 1) * 4 + c];
        out[d + c] = a + (b - a) * tx + (e - a) * ty + (a - b - e + f) * tx * ty;
      }
      out[d + 3] = 255;
    }
  }
  return { rgba: out, width: outWidth, height: outHeight };
}

/**
 * Tilt of the printed frame in degrees, or null when the symbol has no corner
 * finders. The frame is already located for decoding, so an upright frame
 * proves the failed attempt was a quarter turn, not a skew.
 */
function frameTilt(rgba: Uint8ClampedArray, width: number, height: number): number | null {
  return withFrameCache(rgba, () => {
    const located = locateFrame(rgba, width, height);
    const corners = located.ok ? located.frame.corners : undefined;
    if (!corners) return null;
    const degrees = (Math.atan2(corners.tr.y - corners.tl.y, corners.tr.x - corners.tl.x) * 180) / Math.PI;
    return Number.isFinite(degrees) ? -degrees : null;
  });
}

/**
 * Maps the unit square onto the four frame corners. The decoded grid assumes
 * axis-aligned rows, so a keystoned photo is resampled through this transform
 * before the grid decoders see it.
 */
function unitSquareToQuad(
  quad: readonly CornerPoint[],
): readonly [number, number, number, number, number, number, number, number] | null {
  const [p0, p1, p2, p3] = quad;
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
    if (Math.abs(det) < 1e-9) return null;
    g = (dx3 * dy2 - dx2 * dy3) / det;
    h = (dx1 * dy3 - dx3 * dy1) / det;
  }
  return [
    p1.x - p0.x + g * p1.x,
    p3.x - p0.x + h * p3.x,
    p0.x,
    p1.y - p0.y + g * p1.y,
    p3.y - p0.y + h * p3.y,
    p0.y,
    g,
    h,
  ];
}

/** Straightens the located frame quad into a rectangle, keeping a white margin. */
function rectifyFrame(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): { rgba: Uint8ClampedArray; width: number; height: number } | null {
  const located = withFrameCache(rgba, () => locateFrame(rgba, width, height));
  if (!located.ok) return null;
  const corners = located.frame.corners;
  if (!corners) return null;

  const { tl, tr, br, bl } = corners;
  const top = Math.hypot(tr.x - tl.x, tr.y - tl.y);
  const bottom = Math.hypot(br.x - bl.x, br.y - bl.y);
  const left = Math.hypot(bl.x - tl.x, bl.y - tl.y);
  const right = Math.hypot(br.x - tr.x, br.y - tr.y);
  const gridW = Math.round(Math.max(top, bottom));
  const gridH = Math.round(Math.max(left, right));
  if (gridW < 32 || gridH < 32) return null;

  const transform = unitSquareToQuad([tl, tr, br, bl]);
  if (!transform) return null;
  const [a, b, c, d, e, f, g, h] = transform;

  const pad = Math.max(8, Math.round(Math.min(gridW, gridH) * 0.08));
  const outWidth = gridW + 2 * pad;
  const outHeight = gridH + 2 * pad;
  const out = new Uint8ClampedArray(outWidth * outHeight * 4);
  out.fill(255);

  for (let y = 0; y < outHeight; y++) {
    const v = (y - pad) / gridH;
    if (v < 0 || v > 1) continue;
    for (let x = 0; x < outWidth; x++) {
      const u = (x - pad) / gridW;
      if (u < 0 || u > 1) continue;
      const den = g * u + h * v + 1;
      if (Math.abs(den) < 1e-9) continue;
      const sx = (a * u + b * v + c) / den;
      const sy = (d * u + e * v + f) / den;
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      if (x0 < 0 || y0 < 0 || x0 >= width - 1 || y0 >= height - 1) continue;
      const fx = sx - x0;
      const fy = sy - y0;
      const dst = (y * outWidth + x) * 4;
      for (let channel = 0; channel < 3; channel++) {
        const i00 = (y0 * width + x0) * 4 + channel;
        const i10 = i00 + 4;
        const i01 = i00 + width * 4;
        const i11 = i01 + 4;
        const p00 = rgba[i00];
        const p10 = rgba[i10];
        const p01 = rgba[i01];
        const p11 = rgba[i11];
        out[dst + channel] = p00 + (p10 - p00) * fx + (p01 - p00) * fy + (p00 - p10 - p01 + p11) * fx * fy;
      }
    }
  }
  return { rgba: out, width: outWidth, height: outHeight };
}

/**
 * Decodes a COSMAC symbol without knowing which cell geometry it was built
 * with. Hex is tried first: at 16 colours the square grid can also decode a
 * hex symbol, so hex has to win the tie. Square is cheaper to reject than
 * Triangle, so it goes next.
 *
 * A hand-held camera is never level, and the grids are sampled on axis-aligned
 * rows, so a failed first attempt is retried after straightening the tilt.
 */
/**
 * Composites translucent or transparent RGBA pixels onto opaque white.
 * Returns the original buffer untouched when every pixel is already opaque.
 */
const IS_LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

function compositeOntoWhite(rgba: Uint8ClampedArray): Uint8ClampedArray {
  let hasAlpha = false;
  if (IS_LITTLE_ENDIAN && (rgba.byteOffset & 3) === 0 && (rgba.byteLength & 3) === 0) {
    const view = new Uint32Array(rgba.buffer, rgba.byteOffset, rgba.byteLength >>> 2);
    for (let i = 0; i < view.length; i++) {
      if ((view[i] >>> 24) !== 255) {
        hasAlpha = true;
        break;
      }
    }
  } else {
    for (let i = 3; i < rgba.length; i += 4) {
      if (rgba[i] < 255) {
        hasAlpha = true;
        break;
      }
    }
  }
  if (!hasAlpha) return rgba;
  const out = new Uint8ClampedArray(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3] / 255;
    const inv = 1 - a;
    out[i] = Math.round(rgba[i] * a + 255 * inv);
    out[i + 1] = Math.round(rgba[i + 1] * a + 255 * inv);
    out[i + 2] = Math.round(rgba[i + 2] * a + 255 * inv);
    out[i + 3] = 255;
  }
  return out;
}

function invertRgb(rgba: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    out[i] = 255 - rgba[i];
    out[i + 1] = 255 - rgba[i + 1];
    out[i + 2] = 255 - rgba[i + 2];
    out[i + 3] = rgba[i + 3];
  }
  return out;
}

function hasDarkBorder(rgba: Uint8ClampedArray, width: number, height: number): boolean {
  const stepX = Math.max(1, Math.floor(width / 32));
  const stepY = Math.max(1, Math.floor(height / 32));
  let sum = 0;
  let count = 0;
  for (let x = 0; x < width; x += stepX) {
    const top = x * 4;
    const bot = ((height - 1) * width + x) * 4;
    sum += (rgba[top] * 77 + rgba[top + 1] * 150 + rgba[top + 2] * 29) >> 8;
    sum += (rgba[bot] * 77 + rgba[bot + 1] * 150 + rgba[bot + 2] * 29) >> 8;
    count += 2;
  }
  for (let y = 0; y < height; y += stepY) {
    const left = (y * width) * 4;
    const right = (y * width + width - 1) * 4;
    sum += (rgba[left] * 77 + rgba[left + 1] * 150 + rgba[left + 2] * 29) >> 8;
    sum += (rgba[right] * 77 + rgba[right + 1] * 150 + rgba[right + 2] * 29) >> 8;
    count += 2;
  }
  return count > 0 && sum / count < 120;
}

export function decodeLatticeFrame(
  rawRgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: LatticeScanOptions = {},
): LatticeScanHit | null {
  const rgba = compositeOntoWhite(rawRgba);
  const darkBorder = hasDarkBorder(rgba, width, height);
  let inverted: Uint8ClampedArray | null = null;
  if (darkBorder) {
    inverted = invertRgb(rgba);
    const invFastHit = attempt(inverted, width, height, options.palette, options.fallbackPalettes, true, false);
    if (invFastHit) return invFastHit;
  }
  const firstPass = withFrameCache(rgba, () => {
    const direct = attempt(rgba, width, height, options.palette, options.fallbackPalettes, false, !darkBorder);
    if (direct) return { hit: direct, flat: false as const };
    const loc = locateFrame(rgba, width, height);
    return { hit: null, flat: !loc.ok && loc.reason === 'no contrast' };
  });
  if (firstPass.hit) return firstPass.hit;
  if (firstPass.flat) return null;
  if (inverted) {
    const invFullHit = attempt(inverted, width, height, options.palette, options.fallbackPalettes, false, false);
    if (invFullHit) return invFullHit;
  }

  const rectified = rectifyFrame(rgba, width, height);
  if (rectified) {
    const hit = attempt(rectified.rgba, rectified.width, rectified.height, options.palette, options.fallbackPalettes, false, true);
    if (hit) return hit;
  }

  const tilt = frameTilt(rgba, width, height);
  const correction = tilt !== null ? tilt : skewCorrection(rgba, width, height);
  let frame = { rgba, width, height };
  if (Math.abs(correction) >= 1) {
    frame = rotateFrame(rgba, width, height, correction);
    for (const delta of SKEW_RETRY_OFFSETS) {
      const candidate = delta === 0 ? frame : rotateFrame(rgba, width, height, correction + delta);
      // Avoid multiplying 23 fallback palettes × 5 sub-degree skew retries in full-res mode.
      const hit = attempt(
        candidate.rgba,
        candidate.width,
        candidate.height,
        options.palette,
        delta === 0 ? options.fallbackPalettes : undefined,
        delta !== 0,
        delta === 0,
      );
      if (hit) return hit;
    }
  }
  if (options.rotations === false) return null;

  // A quarter-turned phone photo is off by ±90 far more often than 180, so
  // both directions are tried before the half turn.
  for (const turns of [1, -1, 2] as const) {
    const candidate = rotateQuarterTurn(rgba, width, height, turns);
    const hit = attempt(candidate.rgba, candidate.width, candidate.height, options.palette, options.fallbackPalettes, false, true);
    if (hit) return hit;
  }
  return null;
}
