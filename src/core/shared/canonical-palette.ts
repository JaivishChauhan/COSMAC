export type RgbTuple = readonly [number, number, number];

const LUMA_BUCKET_SIZE = 32;
const MAX_CLUSTER_SAMPLES = 512;
const KMEANS_ITERATIONS = 5;
const ACHROMATIC_CHROMA_THRESHOLD = 0.06;
const HUE_ROTATION_DEG = 15;
const BOUNDARY_FLIP_MARGIN = 12;
const MAX_VARIANT_COUNT = 16;

function perceptualLuma(rgb: RgbTuple): number {
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

function rgbHueDeg(rgb: RgbTuple): number {
  const r = rgb[0] / 255;
  const g = rgb[1] / 255;
  const b = rgb[2] / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta < ACHROMATIC_CHROMA_THRESHOLD) return -1;
  let h = 0;
  if (max === r) h = ((g - b) / delta) % 6;
  else if (max === g) h = (b - r) / delta + 2;
  else h = (r - g) / delta + 4;
  h *= 60;
  if (h < 0) h += 360;
  return (h + HUE_ROTATION_DEG) % 360;
}

function normalizeHex(hex: string): string {
  const clean = hex.trim().replace(/^#/, "").toUpperCase();
  if (clean.length === 3) {
    return `#${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`;
  }
  return `#${clean}`;
}

function hexToRgbTuple(hex: string): RgbTuple {
  const n = parseInt(normalizeHex(hex).slice(1), 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

function compareCanonicalRgb(a: RgbTuple, b: RgbTuple): number {
  const la = perceptualLuma(a);
  const lb = perceptualLuma(b);
  const ba = Math.floor(la / LUMA_BUCKET_SIZE);
  const bb = Math.floor(lb / LUMA_BUCKET_SIZE);
  if (ba !== bb) return ba - bb;
  const ha = rgbHueDeg(a);
  const hb = rgbHueDeg(b);
  if (ha !== hb) return ha - hb;
  return la - lb;
}

/**
 * Sorts a palette deterministically by quantized perceptual luminance bucket
 * then hue, so encoder and blind decoder agree on bit-index order without
 * needing a visual colour-key strip.
 */
export function sortPaletteCanonical(palette: readonly RgbTuple[]): RgbTuple[] {
  return [...palette].sort(compareCanonicalRgb);
}

/**
 * Canonical hex-string wrapper for `sortPaletteCanonical`.
 */
export function sortPaletteHexCanonical(hexPalette: readonly string[]): string[] {
  return [...hexPalette]
    .map((hex) => {
      const normalized = normalizeHex(hex);
      return { hex: normalized, rgb: hexToRgbTuple(normalized) };
    })
    .sort((a, b) => compareCanonicalRgb(a.rgb, b.rgb))
    .map((entry) => entry.hex);
}

// Reusable scratch buffers eliminate per-call typed-array and JS-array GC churn
// during blind-fallback scans across many candidate grids.
const pointsScratch = new Float32Array(MAX_CLUSTER_SAMPLES * 3);
const minDistSqScratch = new Float64Array(MAX_CLUSTER_SAMPLES);
const centersScratch = new Float64Array(16 * 3);
const sumRScratch = new Float64Array(16);
const sumGScratch = new Float64Array(16);
const sumBScratch = new Float64Array(16);
const countsScratch = new Uint32Array(16);

/**
 * Deterministic k-means++ clustering over sampled cell RGB triples.
 * Returns `k` centroids sorted with `sortPaletteCanonical`, or `null` if there
 * are not enough distinct samples to form `k` clusters.
 */
export function clusterPaletteFromSamples(
  samples: Float32Array,
  k: number,
): RgbTuple[] | null {
  const total = Math.floor(samples.length / 3);
  if (total < k * 2 || k < 2 || k > 16) return null;

  const stride = Math.max(1, Math.ceil(total / MAX_CLUSTER_SAMPLES));
  let n = 0;
  for (let i = 0; i < total && n < MAX_CLUSTER_SAMPLES; i += stride) {
    const src = i * 3;
    const dst = n * 3;
    pointsScratch[dst] = samples[src];
    pointsScratch[dst + 1] = samples[src + 1];
    pointsScratch[dst + 2] = samples[src + 2];
    n++;
  }
  if (n < k) return null;

  // Seed 0: darkest sample (deterministic).
  let firstIdx = 0;
  let minLuma = Infinity;
  for (let i = 0; i < n; i++) {
    const off = i * 3;
    const l =
      0.2126 * pointsScratch[off] +
      0.7152 * pointsScratch[off + 1] +
      0.0722 * pointsScratch[off + 2];
    if (l < minLuma) {
      minLuma = l;
      firstIdx = i;
    }
  }

  centersScratch[0] = pointsScratch[firstIdx * 3];
  centersScratch[1] = pointsScratch[firstIdx * 3 + 1];
  centersScratch[2] = pointsScratch[firstIdx * 3 + 2];

  // Farthest-point seeding: deterministic approximation to k-means++.
  for (let i = 0; i < n; i++) minDistSqScratch[i] = Infinity;
  for (let c = 1; c < k; c++) {
    const prevOff = (c - 1) * 3;
    const prevR = centersScratch[prevOff];
    const prevG = centersScratch[prevOff + 1];
    const prevB = centersScratch[prevOff + 2];
    let bestIdx = 0;
    let bestDist = -1;
    for (let i = 0; i < n; i++) {
      const off = i * 3;
      const dr = pointsScratch[off] - prevR;
      const dg = pointsScratch[off + 1] - prevG;
      const db = pointsScratch[off + 2] - prevB;
      const d = dr * dr + dg * dg + db * db;
      if (d < minDistSqScratch[i]) minDistSqScratch[i] = d;
      if (minDistSqScratch[i] > bestDist) {
        bestDist = minDistSqScratch[i];
        bestIdx = i;
      }
    }
    if (bestDist <= 1) return null;
    const cOff = c * 3;
    const bOff = bestIdx * 3;
    centersScratch[cOff] = pointsScratch[bOff];
    centersScratch[cOff + 1] = pointsScratch[bOff + 1];
    centersScratch[cOff + 2] = pointsScratch[bOff + 2];
  }

  for (let iter = 0; iter < KMEANS_ITERATIONS; iter++) {
    for (let c = 0; c < k; c++) {
      sumRScratch[c] = 0;
      sumGScratch[c] = 0;
      sumBScratch[c] = 0;
      countsScratch[c] = 0;
    }
    for (let i = 0; i < n; i++) {
      const off = i * 3;
      const pr = pointsScratch[off];
      const pg = pointsScratch[off + 1];
      const pb = pointsScratch[off + 2];
      let bestC = 0;
      let bestD = Infinity;
      for (let c = 0; c < k; c++) {
        const cOff = c * 3;
        const dr = pr - centersScratch[cOff];
        const dg = pg - centersScratch[cOff + 1];
        const db = pb - centersScratch[cOff + 2];
        const d = dr * dr + dg * dg + db * db;
        if (d < bestD) {
          bestD = d;
          bestC = c;
        }
      }
      sumRScratch[bestC] += pr;
      sumGScratch[bestC] += pg;
      sumBScratch[bestC] += pb;
      countsScratch[bestC]++;
    }
    let moved = false;
    for (let c = 0; c < k; c++) {
      const cnt = countsScratch[c];
      if (cnt === 0) continue;
      const cOff = c * 3;
      const nr = sumRScratch[c] / cnt;
      const ng = sumGScratch[c] / cnt;
      const nb = sumBScratch[c] / cnt;
      if (
        Math.abs(nr - centersScratch[cOff]) > 0.5 ||
        Math.abs(ng - centersScratch[cOff + 1]) > 0.5 ||
        Math.abs(nb - centersScratch[cOff + 2]) > 0.5
      ) {
        moved = true;
      }
      centersScratch[cOff] = nr;
      centersScratch[cOff + 1] = ng;
      centersScratch[cOff + 2] = nb;
    }
    if (!moved) break;
  }

  const minClusterCount = k >= 16 ? Math.max(1, Math.floor(n / (k * 12))) : Math.max(2, n / (k * 10));
  const out: RgbTuple[] = [];
  for (let c = 0; c < k; c++) {
    const cnt = countsScratch[c];
    if (cnt === 0 || cnt < minClusterCount) return null;
    const cOff = c * 3;
    out.push([
      Math.round(centersScratch[cOff]),
      Math.round(centersScratch[cOff + 1]),
      Math.round(centersScratch[cOff + 2]),
    ]);
  }
  return sortPaletteCanonical(out);
}

function distToLumaBucketBoundary(luma: number): number {
  const rem = luma % LUMA_BUCKET_SIZE;
  return Math.min(rem, LUMA_BUCKET_SIZE - rem);
}

/**
 * Returns the canonical clustered palette plus adjacent-swap variants for
 * centroids whose perceptual luma falls near a `LUMA_BUCKET_SIZE` boundary
 * (where black/white normalization can shift a swatch across a bucket edge).
 * Capped at `MAX_VARIANT_COUNT` so header checks stay fast.
 */
export function clusterPaletteVariants(
  samples: Float32Array,
  k: number,
): RgbTuple[][] {
  const base = clusterPaletteFromSamples(samples, k);
  if (!base) return [];
  const variants: RgbTuple[][] = [base];
  for (let i = 0; i < base.length - 1 && variants.length < MAX_VARIANT_COUNT; i++) {
    const la = perceptualLuma(base[i]);
    const lb = perceptualLuma(base[i + 1]);
    if (
      distToLumaBucketBoundary(la) <= BOUNDARY_FLIP_MARGIN ||
      distToLumaBucketBoundary(lb) <= BOUNDARY_FLIP_MARGIN
    ) {
      const swapped = [...base];
      swapped[i] = base[i + 1];
      swapped[i + 1] = base[i];
      variants.push(swapped);
    }
  }
  return variants;
}
