export type RgbTuple = readonly [number, number, number];

const LUMA_BUCKET_SIZE = 32;
const MAX_CLUSTER_SAMPLES = 256;
const KMEANS_ITERATIONS = 5;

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
  if (delta < 1e-6) return -1;
  let h = 0;
  if (max === r) h = ((g - b) / delta) % 6;
  else if (max === g) h = (b - r) / delta + 2;
  else h = (r - g) / delta + 4;
  h *= 60;
  return h < 0 ? h + 360 : h;
}

function hexToRgbTuple(hex: string): RgbTuple {
  const clean = hex.trim().replace(/^#/, "");
  const n = parseInt(clean, 16);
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
    .map((hex) => ({ hex: hex.trim().toUpperCase(), rgb: hexToRgbTuple(hex) }))
    .sort((a, b) => compareCanonicalRgb(a.rgb, b.rgb))
    .map((entry) => entry.hex);
}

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
  if (total < k * 2 || k < 2) return null;

  const stride = Math.max(1, Math.floor(total / MAX_CLUSTER_SAMPLES));
  const points: number[] = [];
  for (let i = 0; i < total; i += stride) {
    points.push(samples[i * 3], samples[i * 3 + 1], samples[i * 3 + 2]);
  }
  const n = Math.floor(points.length / 3);
  if (n < k) return null;

  // Seed 0: darkest sample (deterministic).
  let firstIdx = 0;
  let minLuma = Infinity;
  for (let i = 0; i < n; i++) {
    const l = 0.2126 * points[i * 3] + 0.7152 * points[i * 3 + 1] + 0.0722 * points[i * 3 + 2];
    if (l < minLuma) {
      minLuma = l;
      firstIdx = i;
    }
  }

  const centers = new Float64Array(k * 3);
  centers[0] = points[firstIdx * 3];
  centers[1] = points[firstIdx * 3 + 1];
  centers[2] = points[firstIdx * 3 + 2];

  // Farthest-point seeding: deterministic approximation to k-means++.
  const minDistSq = new Float64Array(n);
  minDistSq.fill(Infinity);
  for (let c = 1; c < k; c++) {
    const prevR = centers[(c - 1) * 3];
    const prevG = centers[(c - 1) * 3 + 1];
    const prevB = centers[(c - 1) * 3 + 2];
    let bestIdx = 0;
    let bestDist = -1;
    for (let i = 0; i < n; i++) {
      const dr = points[i * 3] - prevR;
      const dg = points[i * 3 + 1] - prevG;
      const db = points[i * 3 + 2] - prevB;
      const d = dr * dr + dg * dg + db * db;
      if (d < minDistSq[i]) minDistSq[i] = d;
      if (minDistSq[i] > bestDist) {
        bestDist = minDistSq[i];
        bestIdx = i;
      }
    }
    if (bestDist <= 1) return null;
    centers[c * 3] = points[bestIdx * 3];
    centers[c * 3 + 1] = points[bestIdx * 3 + 1];
    centers[c * 3 + 2] = points[bestIdx * 3 + 2];
  }

  const sumR = new Float64Array(k);
  const sumG = new Float64Array(k);
  const sumB = new Float64Array(k);
  const counts = new Uint32Array(k);

  for (let iter = 0; iter < KMEANS_ITERATIONS; iter++) {
    sumR.fill(0);
    sumG.fill(0);
    sumB.fill(0);
    counts.fill(0);
    for (let i = 0; i < n; i++) {
      const pr = points[i * 3];
      const pg = points[i * 3 + 1];
      const pb = points[i * 3 + 2];
      let bestC = 0;
      let bestD = Infinity;
      for (let c = 0; c < k; c++) {
        const dr = pr - centers[c * 3];
        const dg = pg - centers[c * 3 + 1];
        const db = pb - centers[c * 3 + 2];
        const d = dr * dr + dg * dg + db * db;
        if (d < bestD) {
          bestD = d;
          bestC = c;
        }
      }
      sumR[bestC] += pr;
      sumG[bestC] += pg;
      sumB[bestC] += pb;
      counts[bestC]++;
    }
    let moved = false;
    for (let c = 0; c < k; c++) {
      if (counts[c] === 0) continue;
      const nr = sumR[c] / counts[c];
      const ng = sumG[c] / counts[c];
      const nb = sumB[c] / counts[c];
      if (
        Math.abs(nr - centers[c * 3]) > 0.5 ||
        Math.abs(ng - centers[c * 3 + 1]) > 0.5 ||
        Math.abs(nb - centers[c * 3 + 2]) > 0.5
      ) {
        moved = true;
      }
      centers[c * 3] = nr;
      centers[c * 3 + 1] = ng;
      centers[c * 3 + 2] = nb;
    }
    if (!moved) break;
  }

  const out: RgbTuple[] = [];
  for (let c = 0; c < k; c++) {
    out.push([
      Math.round(centers[c * 3]),
      Math.round(centers[c * 3 + 1]),
      Math.round(centers[c * 3 + 2]),
    ]);
  }
  return sortPaletteCanonical(out);
}
