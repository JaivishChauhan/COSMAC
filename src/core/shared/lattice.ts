import { getSpatialPermutation } from '@/core/shared/prng';
import { rsDecodeBlock, rsEncodeBlock } from '@/core/shared/rs-codec';
import { clusterPaletteVariants, sortPaletteHexCanonical } from '@/core/shared/canonical-palette';
import { compressPayload, decompressPayload } from './compress';

/**
 * Shared lattice payload: header, Reed-Solomon, bit packing, frame location and
 * colour sampling. The triangle and honeycomb layouts differ only in geometry.
 */

export type LatticeColours = 2 | 4 | 8 | 16;
export type LatticeBits = 1 | 2 | 3 | 4;
export type LatticeEcLevel = 'L' | 'M' | 'Q' | 'H';

export function bitsForColours(colours: LatticeColours): LatticeBits {
  return colours === 2 ? 1 : colours === 4 ? 2 : colours === 8 ? 3 : 4;
}

export function coloursForBits(bits: LatticeBits): LatticeColours {
  return bits === 1 ? 2 : bits === 2 ? 4 : bits === 3 ? 8 : 16;
}

export function resolveColours(value: number | undefined): LatticeColours {
  return value === 2 || value === 4 || value === 8 || value === 16 ? value : 8;
}

/** Most common symbol first so ordinary scans stay on the fast path. */
export const LATTICE_BITS_ORDER: readonly LatticeBits[] = [3, 2, 1, 4];
export type LatticeFinderShape = 'sharp' | 'rounded' | 'chamfer';
export type LatticeCellStyle =
  | 'sharp'
  | 'rounded'
  | 'inset'
  | 'dot'
  | 'diamond'
  | 'squircle'
  | 'octagon'
  | 'star'
  | 'cross';
export type LatticePalettePresetId = 'classic' | 'neon' | 'matte' | 'vivid' | 'retro' | 'pastel';
export type LatticeField = 'rect' | 'circle' | number;

export const SHAPED_FIELDS: readonly LatticeField[] = [6, 8, 3, 5, 10, 12, 4, 7, 9, 11, 'circle'];

export interface FieldShape {
  readonly normals: readonly (readonly [number, number])[];
  readonly limit: number;
  readonly verts: readonly (readonly [number, number])[];
}

const fieldShapeCache = new Map<string, FieldShape>();

export function fieldShape(field: Exclude<LatticeField, 'rect'>): FieldShape {
  const sides = field === 'circle' ? 0 : Math.max(3, Math.min(12, Math.round(field)));
  const key = sides === 0 ? 'circle' : String(sides);
  const cached = fieldShapeCache.get(key);
  if (cached) return cached;
  const steps = sides >= 3 ? sides : 72;
  const phase = sides % 2 === 1 ? -Math.PI / 2 : 0;
  const circum = 1 / Math.cos(Math.PI / steps);
  const normals: [number, number][] = [];
  const raw: [number, number][] = [];
  let extent = 0;
  for (let k = 0; k < steps; k++) {
    const angle = phase + (k * 2 * Math.PI) / steps;
    normals.push([Math.cos(angle), Math.sin(angle)]);
    const vertex = phase + (Math.PI * (2 * k + 1)) / steps;
    const vx = circum * Math.cos(vertex);
    const vy = circum * Math.sin(vertex);
    raw.push([vx, vy]);
    extent = Math.max(extent, Math.abs(vx), Math.abs(vy));
  }
  const limit = 1 / extent;
  const shape: FieldShape = {
    normals,
    limit,
    verts: raw.map(([x, y]) => [x * limit, y * limit] as const),
  };
  fieldShapeCache.set(key, shape);
  return shape;
}

export type LatticeGeometry = 'hex' | 'square' | 'triangle';

/**
 * Field shapes the contour may fit. Chevron detection can miss or merge a
 * vertex, so the decoded side count is a hint, not a fact; nearby polygons and
 * the circle are tried until the payload checks out.
 */
export function shapedFieldCandidates(vertexCount: number): Exclude<LatticeField, 'rect'>[] {
  const out: Exclude<LatticeField, 'rect'>[] = [];
  for (const delta of [0, -1, 1, -2, 2]) {
    const sides = vertexCount + delta;
    if (sides >= 3 && sides <= 12 && !out.includes(sides)) out.push(sides);
  }
  if (vertexCount === 12) out.push('circle');
  return out;
}

const fieldCellStatsCache = new Map<string, { cells: number; pockets: number }>();

/**
 * Kept cells and (for the square lattice) 2x2 pocket blocks, counted from
 * each row's x-interval so grid selection does not scan the mask for
 * thousands of candidate sizes. Each lattice maps column centres onto the
 * same normalised x.
 */
export function triangleEquilateralRowBounds(
  rows: number,
  cols: number,
  row: number,
): readonly [number, number] | null {
  if (rows < 1 || cols < 1) return null;
  const apexRow = rows - 1;
  const mid = (cols - 1) / 2;
  let apexCol = Math.round(mid);
  if (isTriangleUp(apexRow, apexCol)) {
    apexCol = apexCol > mid ? apexCol - 1 : apexCol + 1;
  }
  if (apexCol < 0 || apexCol >= cols) return null;
  const maxDist = Math.min(apexCol, cols - 1 - apexCol, Math.floor(rows * 0.75));
  const dist = apexRow - row;
  if (dist < 0 || dist > maxDist) return null;
  return [apexCol - dist, apexCol + dist];
}

/**
 * Computes per-row `[first, last]` bounds (flat `Int32Array` of length `rows * 2`)
 * for a shaped triangle field (`field !== 'rect'`, `field !== 3`, `field !== 4`).
 * Starts from the centre-in-polygon row intervals, finds the worst vertex overhang
 * along the boundary only, and extends each row's ends outward while adjacent
 * triangles' three vertices remain inside that existing overhang envelope.
 * Runs in O(rows * nEdges) with zero per-cell mask allocation.
 */
function triangleEnvelopeRowBounds(
  rows: number,
  cols: number,
  field: Exclude<LatticeField, 'rect' | 3 | 4>,
): Int32Array {
  const bounds = new Int32Array(rows * 2);
  const { normals, limit } = fieldShape(field);
  const nEdges = normals.length;
  const cx = (cols + 1) / 2;
  const cy = rows / 2;

  const triH = 20;
  const triCellW = triH * 1.2;
  const halfW = triCellW / 2;
  const gridW = ((cols + 1) * triCellW) / 2;
  const gridH = rows * triH;
  const { radX, radY } = shapedFieldRadii(gridW, gridH);
  const eNx = new Float64Array(nEdges);
  const eNy = new Float64Array(nEdges);
  const eDist = new Float64Array(nEdges);
  for (let i = 0; i < nEdges; i++) {
    const gx = normals[i][0] / radX;
    const gy = normals[i][1] / radY;
    const len = Math.hypot(gx, gy) || 1;
    eNx[i] = gx / len;
    eNy[i] = gy / len;
    eDist[i] = limit / len;
  }

  const cellOverhang = (row: number, col: number): number => {
    const up = ((row + col) & 1) === 0;
    const bandTop = -gridH / 2 + row * triH;
    const bandBot = bandTop + triH;
    const x = -gridW / 2 + ((col + 1) * triCellW) / 2;
    const xL = x - halfW;
    const xR = x + halfW;
    let worst = -Infinity;
    for (let i = 0; i < nEdges; i++) {
      const nx = eNx[i];
      const ny = eNy[i];
      const dist = eDist[i];
      let o0: number;
      let o1: number;
      let o2: number;
      if (up) {
        o0 = x * nx + bandTop * ny - dist;
        o1 = xR * nx + bandBot * ny - dist;
        o2 = xL * nx + bandBot * ny - dist;
      } else {
        o0 = xL * nx + bandTop * ny - dist;
        o1 = xR * nx + bandTop * ny - dist;
        o2 = x * nx + bandBot * ny - dist;
      }
      if (o0 > worst) worst = o0;
      if (o1 > worst) worst = o1;
      if (o2 > worst) worst = o2;
    }
    return worst;
  };

  let minRow = rows;
  let maxRow = -1;
  let maxOver = 0;
  for (let row = 0; row < rows; row++) {
    const ny = (row + 0.5 - cy) / cy;
    let lo = -Infinity;
    let hi = Infinity;
    for (let i = 0; i < nEdges; i++) {
      const ax = normals[i][0];
      const rest = limit - normals[i][1] * ny;
      if (ax > 0) {
        const v = rest / ax;
        if (v < hi) hi = v;
      } else if (ax < 0) {
        const v = rest / ax;
        if (v > lo) lo = v;
      } else if (rest < 0) {
        hi = -Infinity;
        break;
      }
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi < lo) {
      bounds[row * 2] = 0;
      bounds[row * 2 + 1] = -1;
      continue;
    }
    const first = Math.max(0, Math.ceil(lo * cx + cx - 1));
    const last = Math.min(cols - 1, Math.floor(hi * cx + cx - 1));
    bounds[row * 2] = first;
    bounds[row * 2 + 1] = last;
    if (last >= first) {
      if (row < minRow) minRow = row;
      if (row > maxRow) maxRow = row;
      const oL = cellOverhang(row, first);
      if (oL > maxOver) maxOver = oL;
      if (first + 1 <= last) {
        const oL2 = cellOverhang(row, first + 1);
        if (oL2 > maxOver) maxOver = oL2;
      }
      if (last !== first) {
        const oR = cellOverhang(row, last);
        if (oR > maxOver) maxOver = oR;
      }
      if (last - 1 >= first) {
        const oR2 = cellOverhang(row, last - 1);
        if (oR2 > maxOver) maxOver = oR2;
      }
    }
  }
  if (maxRow >= minRow) {
    // Top and bottom rows can attain max overhang at interior columns.
    for (const edgeRow of [minRow, maxRow]) {
      const f = bounds[edgeRow * 2];
      const l = bounds[edgeRow * 2 + 1];
      for (let col = f; col <= l; col++) {
        const o = cellOverhang(edgeRow, col);
        if (o > maxOver) maxOver = o;
      }
    }
  }

  const tol = maxOver + 1e-6;
  for (let row = 0; row < rows; row++) {
    let first = bounds[row * 2];
    let last = bounds[row * 2 + 1];
    if (last < first) {
      // Empty rows immediately bordering the field (e.g. heptagon top row) can
      // still fit a contiguous run inside the existing overhang envelope.
      if (row === minRow - 1 || row === maxRow + 1) {
        let f = -1;
        let l = -1;
        for (let col = 0; col < cols; col++) {
          if (cellOverhang(row, col) <= tol) {
            if (f < 0) f = col;
            l = col;
          }
        }
        if (f >= 0) {
          bounds[row * 2] = f;
          bounds[row * 2 + 1] = l;
        }
      }
      continue;
    }
    // Extend contiguously at each edge so an out-of-envelope cell is never bridged in.
    for (let step = 1; step <= 2; step++) {
      const c = first - 1;
      if (c >= 0 && cellOverhang(row, c) <= tol) first = c;
      else break;
    }
    for (let step = 1; step <= 2; step++) {
      const c = last + 1;
      if (c < cols && cellOverhang(row, c) <= tol) last = c;
      else break;
    }
    bounds[row * 2] = first;
    bounds[row * 2 + 1] = last;
  }
  return bounds;
}

const quadEnvelopeCache = new Map<string, Int32Array>();

/**
 * Per-row `[first, last]` bounds (flat `Int32Array` length `rows * 2`) for
 * hex and square shaped fields. Starts from the centre-in-polygon row
 * intervals, finds the worst cell-vertex overhang among kept boundary cells,
 * then keeps every contiguous row run whose cells stay inside that same
 * overhang envelope. Shared by masks, `fieldCellStats`, and overhang sizing so
 * encoder, renderer, and decoder keep identical cell sets.
 */
export function quadEnvelopeRowBounds(
  geometry: 'hex' | 'square',
  rows: number,
  cols: number,
  field: Exclude<LatticeField, 'rect'>,
): Int32Array {
  const key = `${geometry}:${rows}x${cols}:${field}`;
  const cached = quadEnvelopeCache.get(key);
  if (cached) return cached;
  const bounds = new Int32Array(rows * 2);
  if (rows < 1 || cols < 1) {
    quadEnvelopeCache.set(key, bounds);
    return bounds;
  }
  const { normals, limit } = fieldShape(field);
  const nEdges = normals.length;
  const cellW = 1;
  const hexR = cellW / Math.sqrt(3);
  const hexPitch = 1.5 * hexR;
  const gridW = geometry === 'hex' ? cols * cellW + cellW / 2 : cols * cellW;
  const gridH = geometry === 'hex' ? (rows - 1) * hexPitch + 2 * hexR : rows * cellW;
  const { radX, radY } = shapedFieldRadii(gridW, gridH);
  const eNx = new Float64Array(nEdges);
  const eNy = new Float64Array(nEdges);
  const eDist = new Float64Array(nEdges);
  const eSupport = new Float64Array(nEdges);
  for (let i = 0; i < nEdges; i++) {
    const gx = normals[i][0] / radX;
    const gy = normals[i][1] / radY;
    const len = Math.hypot(gx, gy) || 1;
    const nx = gx / len;
    const ny = gy / len;
    eNx[i] = nx;
    eNy[i] = ny;
    eDist[i] = limit / len;
    if (geometry === 'square') {
      eSupport[i] = (cellW / 2) * (Math.abs(nx) + Math.abs(ny));
    } else {
      const hw = cellW / 2;
      const hh = hexR / 2;
      const vx = [0, hw, hw, 0, -hw, -hw];
      const vy = [-hexR, -hh, hh, hexR, hh, -hh];
      let support = -Infinity;
      for (let v = 0; v < 6; v++) {
        const p = vx[v] * nx + vy[v] * ny;
        if (p > support) support = p;
      }
      eSupport[i] = support;
    }
  }
  const centreX = geometry === 'hex' ? (cols + 0.5) / 2 : cols / 2;
  const centreY = rows / 2;
  const cellX = (row: number, col: number): number =>
    geometry === 'hex'
      ? -gridW / 2 + (col + 0.5 + (row % 2 === 1 ? 0.5 : 0)) * cellW
      : -gridW / 2 + (col + 0.5) * cellW;
  const cellY = (row: number): number =>
    geometry === 'hex' ? -gridH / 2 + hexR + row * hexPitch : -gridH / 2 + (row + 0.5) * cellW;
  const cellOverhang = (row: number, col: number): number => {
    const x = cellX(row, col);
    const y = cellY(row);
    let worst = -Infinity;
    for (let i = 0; i < nEdges; i++) {
      const over = x * eNx[i] + y * eNy[i] + eSupport[i] - eDist[i];
      if (over > worst) worst = over;
    }
    return worst;
  };

  let minRow = rows;
  let maxRow = -1;
  let maxOver = 0;
  for (let row = 0; row < rows; row++) {
    const ny = (row + 0.5 - centreY) / centreY;
    const offset = 0.5 + (geometry === 'hex' && row % 2 === 1 ? 0.5 : 0);
    let lo = -Infinity;
    let hi = Infinity;
    for (let i = 0; i < nEdges; i++) {
      const ax = normals[i][0];
      const rest = limit - normals[i][1] * ny;
      if (ax > 0) hi = Math.min(hi, rest / ax);
      else if (ax < 0) lo = Math.max(lo, rest / ax);
      else if (rest < 0) {
        hi = -Infinity;
        break;
      }
    }
    const first = Math.max(0, Math.ceil(lo * centreX + centreX - offset));
    const last = Math.min(cols - 1, Math.floor(hi * centreX + centreX - offset));
    if (last >= first) {
      bounds[row * 2] = first;
      bounds[row * 2 + 1] = last;
      if (row < minRow) minRow = row;
      if (row > maxRow) maxRow = row;
      const oFirst = cellOverhang(row, first);
      if (oFirst > maxOver) maxOver = oFirst;
      if (last !== first) {
        const oLast = cellOverhang(row, last);
        if (oLast > maxOver) maxOver = oLast;
      }
    } else {
      bounds[row * 2] = 0;
      bounds[row * 2 + 1] = -1;
    }
  }

  const tol = maxOver + 1e-6;
  for (let row = 0; row < rows; row++) {
    const baseFirst = bounds[row * 2];
    const baseLast = bounds[row * 2 + 1];
    const hadBaseline = baseLast >= baseFirst;
    if (!hadBaseline && row !== minRow - 1 && row !== maxRow + 1) continue;
    const y = cellY(row);
    const xOff =
      geometry === 'hex'
        ? 0.5 + (row % 2 === 1 ? 0.5 : 0) - gridW / 2
        : 0.5 - gridW / 2;
    let lo = 0;
    let hi = cols - 1;
    let ok = true;
    for (let i = 0; i < nEdges; i++) {
      const nx = eNx[i];
      const rhs = tol - y * eNy[i] - eSupport[i] + eDist[i];
      if (Math.abs(nx) < 1e-12) {
        if (rhs < 0) {
          ok = false;
          break;
        }
      } else {
        const bound = rhs / nx - xOff;
        if (nx > 0) hi = Math.min(hi, bound);
        else lo = Math.max(lo, bound);
      }
    }
    if (!ok) {
      bounds[row * 2] = 0;
      bounds[row * 2 + 1] = -1;
      continue;
    }
    let first = Math.max(0, Math.ceil(lo - 1e-9));
    let last = Math.min(cols - 1, Math.floor(hi + 1e-9));
    if (hadBaseline) {
      if (last < first) {
        first = baseFirst;
        last = baseLast;
      } else {
        if (first > baseFirst) first = baseFirst;
        if (last < baseLast) last = baseLast;
      }
    }
    if (last >= first) {
      bounds[row * 2] = first;
      bounds[row * 2 + 1] = last;
    } else {
      bounds[row * 2] = 0;
      bounds[row * 2 + 1] = -1;
    }
  }
  quadEnvelopeCache.set(key, bounds);
  return bounds;
}

/**
 * Computes the kept-cell mask for a shaped triangle field. Shares
 * `triangleEnvelopeRowBounds` with `fieldCellStats` so encoder, renderer,
 * and decoder always agree identically.
 */
export function triangleShapedFieldMask(
  rows: number,
  cols: number,
  field: LatticeField,
): Uint8Array {
  const mask = new Uint8Array(rows * cols);
  if (field === 'rect') {
    mask.fill(1);
    return mask;
  }
  if (field === 3) {
    for (let row = 0; row < rows; row++) {
      const bounds = triangleEquilateralRowBounds(rows, cols, row);
      if (!bounds) continue;
      const base = row * cols;
      for (let col = bounds[0]; col <= bounds[1]; col++) mask[base + col] = 1;
    }
    return mask;
  }
  if (field === 4) {
    const { normals, limit } = fieldShape(field);
    const cx = (cols + 1) / 2;
    const cy = rows / 2;
    for (let row = 0; row < rows; row++) {
      const ny = (row + 0.5 - cy) / cy;
      const base = row * cols;
      for (let col = 0; col < cols; col++) {
        const nx = (col + 1 - cx) / cx;
        mask[base + col] = normals.every(([ax, ay]) => nx * ax + ny * ay <= limit) ? 1 : 0;
      }
    }
    return mask;
  }
  const bounds = triangleEnvelopeRowBounds(rows, cols, field);
  for (let row = 0; row < rows; row++) {
    const first = bounds[row * 2];
    const last = bounds[row * 2 + 1];
    if (last < first) continue;
    const base = row * cols;
    for (let col = first; col <= last; col++) mask[base + col] = 1;
  }
  return mask;
}

function fieldCellStats(
  geometry: LatticeGeometry,
  rows: number,
  cols: number,
  field: LatticeField,
): { cells: number; pockets: number } {
  if (field === 'rect') {
    return {
      cells: rows * cols,
      pockets: geometry === 'square' ? Math.max(0, rows - 1) * Math.max(0, cols - 1) : 0,
    };
  }
  const key = `${geometry}:${rows}x${cols}:${field}`;
  const cached = fieldCellStatsCache.get(key);
  if (cached) return cached;
  if (geometry === 'triangle' && field !== 4) {
    let cells = 0;
    if (field === 3) {
      for (let row = 0; row < rows; row++) {
        const b = triangleEquilateralRowBounds(rows, cols, row);
        if (b) cells += b[1] - b[0] + 1;
      }
    } else {
      const bounds = triangleEnvelopeRowBounds(rows, cols, field);
      for (let row = 0; row < rows; row++) {
        const first = bounds[row * 2];
        const last = bounds[row * 2 + 1];
        if (last >= first) cells += last - first + 1;
      }
    }
    const stats = { cells, pockets: 0 };
    fieldCellStatsCache.set(key, stats);
    return stats;
  }
  if (geometry === 'hex' || geometry === 'square') {
    const bounds = quadEnvelopeRowBounds(geometry, rows, cols, field);
    let cells = 0;
    let pockets = 0;
    let prevFirst = 0;
    let prevLast = -1;
    for (let row = 0; row < rows; row++) {
      const first = bounds[row * 2];
      const last = bounds[row * 2 + 1];
      if (last >= first) cells += last - first + 1;
      if (geometry === 'square') {
        if (row > 0) {
          const firstBoth = Math.max(prevFirst, first);
          const lastBoth = Math.min(prevLast, last);
          if (lastBoth > firstBoth) pockets += lastBoth - firstBoth;
        }
        prevFirst = first;
        prevLast = last;
      }
    }
    const stats = { cells, pockets };
    fieldCellStatsCache.set(key, stats);
    return stats;
  }
  const { normals, limit } = fieldShape(field);
  const centreX = (cols + 1) / 2;
  const centreY = rows / 2;
  let cells = 0;
  for (let row = 0; row < rows; row++) {
    const ny = (row + 0.5 - centreY) / centreY;
    let lo = -Infinity;
    let hi = Infinity;
    for (const [ax, ay] of normals) {
      const rest = limit - ay * ny;
      if (ax > 0) hi = Math.min(hi, rest / ax);
      else if (ax < 0) lo = Math.max(lo, rest / ax);
      else if (rest < 0) {
        hi = -Infinity;
        break;
      }
    }
    const first = Math.max(0, Math.ceil(lo * centreX + centreX - 1));
    const last = Math.min(cols - 1, Math.floor(hi * centreX + centreX - 1));
    if (last >= first) cells += last - first + 1;
  }
  const stats = { cells, pockets: 0 };
  fieldCellStatsCache.set(key, stats);
  return stats;
}

export function fieldCellCount(
  geometry: LatticeGeometry,
  rows: number,
  cols: number,
  field: LatticeField,
): number {
  return fieldCellStats(geometry, rows, cols, field).cells;
}

/** Pockets (2x2 kept-cell blocks) of a square shaped field. */
export function fieldPocketCount(rows: number, cols: number, field: LatticeField): number {
  return fieldCellStats('square', rows, cols, field).pockets;
}

export function compactSamples(samples: Float32Array, mask: Uint8Array): Float32Array {
  let kept = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i]) kept++;
  const out = new Float32Array(kept * 3);
  let p = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const off = i * 3;
    out[p++] = samples[off];
    out[p++] = samples[off + 1];
    out[p++] = samples[off + 2];
  }
  return out;
}

export interface LatticePlate {
  readonly path: string;
  readonly viewBox: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly fill?: string;
  readonly scale?: number;
  /** Inscribed center & half-side in viewBox coordinates so fallback symbols stay strictly inside the shape border. */
  readonly safeBox?: { readonly cx: number; readonly cy: number; readonly halfSize: number };
}

export interface LatticeRenderStyle {
  readonly background?: string;
  readonly finderColor?: string;
  readonly finderShape?: LatticeFinderShape;
  readonly cellShape?: LatticeCellStyle;
  readonly cellStyle?: LatticeCellStyle;
  readonly cellScale?: number;
  readonly cellGap?: number;
  /** Corner roundness for `rounded`/`squircle` cells, 0..1. 0.5 keeps the stock look. */
  readonly cellRadius?: number;
  /** 1-3 character monogram drawn over a reserved centre plaque. */
  readonly logo?: string;
  readonly plate?: LatticePlate;
}

export interface PaletteSet {
  readonly label: string;
  readonly 2: readonly string[];
  readonly 4: readonly string[];
  readonly 8: readonly string[];
  readonly 16: readonly string[];
}

/** Builds every depth from one ordered 16-colour list so lower depths stay prefixes. */
export function paletteSet(label: string, colours: readonly string[]): PaletteSet {
  return {
    label,
    2: colours.slice(0, 2),
    4: colours.slice(0, 4),
    8: colours.slice(0, 8),
    16: colours,
  };
}

export const LATTICE_PALETTES: Record<LatticeColours, readonly string[]> = {
  2: ['#000000', '#FFE000'],
  4: ['#000000', '#FFE000', '#00C000', '#E00000'],
  8: ['#000000', '#FFE000', '#00C000', '#E00000', '#FFFFFF', '#00E0E0', '#F080E0', '#2030E0'],
  16: [
    '#000000', '#FFE000', '#00C000', '#E00000',
    '#FFFFFF', '#00E0E0', '#F080E0', '#2030E0',
    '#707070', '#FFF085', '#85E185', '#EB5C5C',
    '#B8B8B8', '#005A5A', '#4D2948', '#707BEB',
  ],
};

export const LATTICE_PALETTE_PRESETS: Record<LatticePalettePresetId, PaletteSet> = {
  classic: paletteSet('Signal', LATTICE_PALETTES[16]),
  neon: paletteSet('Acid Arcade', [
    '#0A0A12', '#FF1744', '#FFEE00', '#00D830',
    '#F8FAFC', '#00E5FF', '#FF38D0', '#2979FF',
    '#76767A', '#8F0D26', '#8F8500', '#99EFAC',
    '#9FA0A1', '#00808F', '#A32485', '#87B4FF',
  ]),
  matte: paletteSet('Muted Studio', [
    '#18181B', '#EC4899', '#EAB308', '#16A34A',
    '#FAFAFA', '#06B6D4', '#DC2626', '#2563EB',
    '#7E7E7F', '#F499C6', '#F5DB88', '#8FD3A8',
    '#505050', '#035766', '#7B1515', '#739BF2',
  ]),
  vivid: paletteSet('High Chroma', [
    '#111111', '#00C8E6', '#E60026', '#FFD600',
    '#FFFFFF', '#00B84D', '#EB47B8', '#1A4DFF',
    '#7A7A7A', '#008093', '#F7ADBA', '#8F7800',
    '#525252', '#85DDAA', '#A93384', '#7F9BFF',
  ]),
  retro: paletteSet('Seventies', [
    '#141020', '#F5D033', '#2BB656', '#D92B3A',
    '#FFFDF5', '#22C4D6', '#E066C0', '#2E5BFF',
    '#7B7982', '#766418', '#99DCAE', '#F3BBC0',
    '#52514E', '#188D9A', '#A1498A', '#8AA3FF',
  ]),
  pastel: paletteSet('Soft Pop', [
    '#1C1917', '#F87171', '#FACC15', '#4ADE80',
    '#FFFFFF', '#22D3EE', '#F472B6', '#60A5FA',
    '#6E6C6B', '#FCC6C6', '#A0830D', '#9AEDB8',
    '#A3A3A3', '#168798', '#B05283', '#264264',
  ]),
};

export class PaletteError extends RangeError {}

const HEX_COLOUR = /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

function canonicalPaletteColour(colour: string): string {
  if (typeof colour !== 'string') {
    throw new PaletteError('custom palette colours must be hex strings');
  }
  const match = HEX_COLOUR.exec(colour.trim());
  if (!match) {
    throw new PaletteError(`custom palette colour "${colour}" must be a 3- or 6-digit hex colour`);
  }
  const hex =
    match[1].length === 3
      ? match[1]
          .split('')
          .map((digit) => digit + digit)
          .join('')
      : match[1];
  return `#${hex.toUpperCase()}`;
}

function uniqueCustomPalette(palette: readonly string[]): readonly string[] {
  const seen = new Map<string, number>();
  return palette.map((colour, index) => {
    const canonical = canonicalPaletteColour(colour);
    const previous = seen.get(canonical);
    if (previous !== undefined) {
      throw new PaletteError(
        `custom palette colours must be unique: slots ${previous + 1} and ${index + 1} both use ${canonical}`,
      );
    }
    seen.set(canonical, index);
    return canonical;
  });
}

export function getLatticePalette(
  colours: LatticeColours,
  preset: LatticePalettePresetId = 'classic',
  customPalette?: readonly string[],
  preservePaletteOrder = false,
): readonly string[] {
  if (customPalette && customPalette.length === colours) {
    const validated = uniqueCustomPalette(customPalette);
    return preservePaletteOrder ? validated : sortPaletteHexCanonical(validated);
  }
  return LATTICE_PALETTE_PRESETS[preset]?.[colours] ?? LATTICE_PALETTES[colours];
}

const hexToRgb = (hex: string): readonly [number, number, number] => {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
};

export const PALETTE_RGB: Record<LatticeColours, readonly (readonly [number, number, number])[]> = {
  2: LATTICE_PALETTES[2].map(hexToRgb),
  4: LATTICE_PALETTES[4].map(hexToRgb),
  8: LATTICE_PALETTES[8].map(hexToRgb),
  16: LATTICE_PALETTES[16].map(hexToRgb),
};

export const EC_BYTES: Record<LatticeEcLevel, number> = { L: 18, M: 30, Q: 46, H: 64 };
/** The header stores only the level, so symbols drawn before the parity grew need a retry. */
export const LEGACY_EC_BYTES: Record<LatticeEcLevel, number> = { L: 12, M: 18, Q: 24, H: 30 };
export const EC_LEVELS: readonly LatticeEcLevel[] = ['L', 'M', 'Q', 'H'];
export const MAGIC = 0xa7;
export const MAGIC_COMPRESSED = 0xa8;
export const MAGIC_DUAL = 0xa9;
export const MAGIC_COMPRESSED_DUAL = 0xaa;
export const MAGIC_INTERSTITIAL = 0xab;
export const MAGIC_MAX = 0xae;
export const MAGIC_SELF_CAL = 0xb0;
export const MAGIC_SELF_CAL_MAX = 0xb7;
export const HEADER_BYTES = 8;

export function dualPipFill(hexColor: string): string {
  const clean = hexColor.replace('#', '');
  const v = Number.parseInt(clean, 16);
  const r = (v >> 16) & 0xff;
  const g = (v >> 8) & 0xff;
  const b = v & 0xff;
  return luma(r, g, b) >= 128 ? '#000000' : '#FFFFFF';
}
export const MAX_CODEWORD = 255;
export const MAX_RS_BLOCK = MAX_CODEWORD;

interface RsBlockLayout {
  readonly blockCount: number;
  readonly baseLen: number;
  readonly extra: number;
  readonly totalBytes: number;
}

function rsBlockLayout(dataLength: number, ecBytes: number): RsBlockLayout {
  const maxDataPerBlock = MAX_RS_BLOCK - ecBytes;
  const blockCount = Math.max(1, Math.ceil(dataLength / maxDataPerBlock));
  return {
    blockCount,
    baseLen: Math.floor(dataLength / blockCount),
    extra: dataLength % blockCount,
    totalBytes: dataLength + blockCount * ecBytes,
  };
}

export function crc16(bytes: Uint8Array): number {
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i] << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc & 0xffff;
}

export function bytesToSymbols(bytes: Uint8Array, bits: number, symbolCount: number): Uint8Array {
  const out = new Uint8Array(symbolCount);
  let bitPos = 0;
  for (let s = 0; s < symbolCount; s++) {
    let value = 0;
    for (let b = 0; b < bits; b++) {
      const byteIndex = bitPos >> 3;
      const bit = byteIndex < bytes.length ? (bytes[byteIndex] >> (7 - (bitPos & 7))) & 1 : 0;
      value = (value << 1) | bit;
      bitPos++;
    }
    out[s] = value;
  }
  return out;
}

export function symbolsToBytes(symbols: Uint8Array, bits: number, byteCount: number): Uint8Array {
  const out = new Uint8Array(byteCount);
  for (let b = 0; b < byteCount * 8; b++) {
    const symbol = symbols[(b / bits) | 0];
    const shift = bits - 1 - (b % bits);
    const bit = symbol === undefined ? 0 : (symbol >> shift) & 1;
    if (bit) out[b >> 3] |= 0x80 >> (b & 7);
  }
  return out;
}

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function luma(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

export function fastLuma(r: number, g: number, b: number): number {
  return (r * 77 + g * 150 + b * 29) >> 8;
}

let diskR = 0;
let diskG = 0;
let diskB = 0;

function sampleDisk(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radius: number,
): void {
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  const x0 = Math.max(0, Math.floor(cx - radius));
  const x1 = Math.min(width - 1, Math.ceil(cx + radius));
  const y0 = Math.max(0, Math.floor(cy - radius));
  const y1 = Math.min(height - 1, Math.ceil(cy + radius));
  const r2 = radius * radius;
  for (let y = y0; y <= y1; y++) {
    const dy = y - cy;
    const dy2 = dy * dy;
    const rowOff = y * width;
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx;
      if (dx * dx + dy2 > r2) continue;
      const idx = (rowOff + x) * 4;
      r += rgba[idx];
      g += rgba[idx + 1];
      b += rgba[idx + 2];
      count++;
    }
  }
  if (count === 0) {
    const idx =
      (Math.min(height - 1, Math.max(0, Math.round(cy))) * width +
        Math.min(width - 1, Math.max(0, Math.round(cx)))) *
      4;
    diskR = rgba[idx];
    diskG = rgba[idx + 1];
    diskB = rgba[idx + 2];
    return;
  }
  const inv = 1 / count;
  diskR = r * inv;
  diskG = g * inv;
  diskB = b * inv;
}

/**
 * Samples a single rounded pixel directly into `out[offset..offset+2]` during
 * fast header probes so wrong candidate grids skip full disk averaging.
 */
export function samplePointScaledInto(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  black: RgbRef,
  invSpanR: number,
  invSpanG: number,
  invSpanB: number,
  out: Float32Array,
  offset: number,
): void {
  const x = Math.min(width - 1, Math.max(0, Math.round(cx)));
  const y = Math.min(height - 1, Math.max(0, Math.round(cy)));
  const idx = (y * width + x) * 4;
  out[offset] = (rgba[idx] - black.r) * invSpanR;
  out[offset + 1] = (rgba[idx + 1] - black.g) * invSpanG;
  out[offset + 2] = (rgba[idx + 2] - black.b) * invSpanB;
}

/**
 * Fast point-sampled ring+center probe for dual-channel header rejection.
 * Skips the 8-point pip search whenever the center already exceeds the pip
 * contrast threshold.
 */
export function sampleDualPointInto(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  ringRadius: number,
  black: RgbRef,
  invSpanR: number,
  invSpanG: number,
  invSpanB: number,
  ringOut: Float32Array,
  centerLumaOut: Float32Array,
  idx: number,
): void {
  const maxW = width - 1;
  const maxH = height - 1;
  const rx0 = Math.min(maxW, Math.max(0, Math.round(cx + ringRadius)));
  const ry0 = Math.min(maxH, Math.max(0, Math.round(cy)));
  const rx1 = Math.min(maxW, Math.max(0, Math.round(cx - ringRadius)));
  const rx2 = Math.min(maxW, Math.max(0, Math.round(cx)));
  const ry2 = Math.min(maxH, Math.max(0, Math.round(cy + ringRadius)));
  const ry3 = Math.min(maxH, Math.max(0, Math.round(cy - ringRadius)));
  const i0 = (ry0 * width + rx0) * 4;
  const i1 = (ry0 * width + rx1) * 4;
  const i2 = (ry2 * width + rx2) * 4;
  const i3 = (ry3 * width + rx2) * 4;
  const r = ((rgba[i0] + rgba[i1] + rgba[i2] + rgba[i3]) * 0.25 - black.r) * invSpanR;
  const g = ((rgba[i0 + 1] + rgba[i1 + 1] + rgba[i2 + 1] + rgba[i3 + 1]) * 0.25 - black.g) * invSpanG;
  const b = ((rgba[i0 + 2] + rgba[i1 + 2] + rgba[i2 + 2] + rgba[i3 + 2]) * 0.25 - black.b) * invSpanB;
  const off = idx * 3;
  ringOut[off] = r;
  ringOut[off + 1] = g;
  ringOut[off + 2] = b;
  const ringLuma = 0.299 * r + 0.587 * g + 0.114 * b;
  const ic = (ry0 * width + rx2) * 4;
  let centerLuma =
    0.299 * (rgba[ic] - black.r) * invSpanR +
    0.587 * (rgba[ic + 1] - black.g) * invSpanG +
    0.114 * (rgba[ic + 2] - black.b) * invSpanB;
  let contrast = Math.abs(centerLuma - ringLuma);
  if (contrast <= 55) {
    const probe = Math.max(1.5, ringRadius * 0.35);
    for (let k = 0; k < KERNEL_OFFSETS.length; k += 2) {
      const px = Math.min(maxW, Math.max(0, Math.round(cx + KERNEL_OFFSETS[k] * probe)));
      const py = Math.min(maxH, Math.max(0, Math.round(cy + KERNEL_OFFSETS[k + 1] * probe)));
      const ip = (py * width + px) * 4;
      const l =
        0.299 * (rgba[ip] - black.r) * invSpanR +
        0.587 * (rgba[ip + 1] - black.g) * invSpanG +
        0.114 * (rgba[ip + 2] - black.b) * invSpanB;
      const diff = Math.abs(l - ringLuma);
      if (diff > contrast) {
        contrast = diff;
        centerLuma = l;
        if (contrast > 55) break;
      }
    }
  }
  centerLumaOut[idx] = centerLuma;
}

/**
 * Samples a cell disk directly into `out[offset..offset+2]` normalized against
 * `[black, black+span]`, avoiding per-cell object allocations in tight loops.
 */
export function sampleScaledInto(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radius: number,
  black: RgbRef,
  invSpanR: number,
  invSpanG: number,
  invSpanB: number,
  out: Float32Array,
  offset: number,
): void {
  sampleDisk(rgba, width, height, cx, cy, radius);
  out[offset] = (diskR - black.r) * invSpanR;
  out[offset + 1] = (diskG - black.g) * invSpanG;
  out[offset + 2] = (diskB - black.b) * invSpanB;
}

export interface RgbRef {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export function sampleRef(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radius: number,
): RgbRef {
  sampleDisk(rgba, width, height, cx, cy, radius);
  return { r: diskR, g: diskG, b: diskB };
}

/**
 * Darkest well-sampled ink inside the field. The finder arms can be printed in
 * any palette colour, so they cannot anchor the black-to-white normalisation;
 * the darkest cell can.
 */
function darkestInk(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): RgbRef {
  let best = Infinity;
  let bx = x0;
  let by = y0;
  for (let y = y0; y <= y1; y += 2) {
    const rowOff = y * width;
    for (let x = x0; x <= x1; x += 2) {
      const idx = (rowOff + x) * 4;
      const value = fastLuma(rgba[idx], rgba[idx + 1], rgba[idx + 2]);
      if (value < best) {
        best = value;
        bx = x;
        by = y;
      }
    }
  }
  return sampleRef(rgba, width, height, bx, by, 2);
}

/**
 * Avoids scanning the entire interior when the located finder/tick ink is
 * already near true black.
 */
function resolveBlackInk(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  primary: RgbRef,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): RgbRef {
  const primaryLuma = luma(primary.r, primary.g, primary.b);
  if (primaryLuma <= 5) return primary;
  const innerInk = darkestInk(rgba, width, height, x0, y0, x1, y1);
  return primaryLuma <= luma(innerInk.r, innerInk.g, innerInk.b) ? primary : innerInk;
}

export function nearestPaletteIndex(
  r: number,
  g: number,
  b: number,
  palette: readonly (readonly [number, number, number])[],
): number {
  let best = 0;
  let bestDist = Infinity;
  for (let p = 0; p < palette.length; p++) {
    const [pr, pg, pb] = palette[p];
    const dr = r - pr;
    const dg = g - pg;
    const db = b - pb;
    const dist = dr * dr + dg * dg + db * db;
    if (dist < bestDist) {
      bestDist = dist;
      best = p;
    }
  }
  return best;
}

export interface PaletteMatch {
  readonly index: number;
  readonly second: number;
  /** Squared RGB gap to the runner-up. Near zero means the cell is ambiguous. */
  readonly margin: number;
}

export function nearestPaletteMatch(
  r: number,
  g: number,
  b: number,
  palette: readonly (readonly [number, number, number])[],
): PaletteMatch {
  let best = 0;
  let second = 0;
  let bestDist = Infinity;
  let secondDist = Infinity;
  for (let p = 0; p < palette.length; p++) {
    const [pr, pg, pb] = palette[p];
    const dr = r - pr;
    const dg = g - pg;
    const db = b - pb;
    const dist = dr * dr + dg * dg + db * db;
    if (dist < bestDist) {
      secondDist = bestDist;
      second = best;
      bestDist = dist;
      best = p;
    } else if (dist < secondDist) {
      secondDist = dist;
      second = p;
    }
  }
  return { index: best, second, margin: secondDist - bestDist };
}

interface PaletteTone {
  readonly max: number;
  readonly chroma: number;
  readonly dirX: number;
  readonly dirY: number;
  readonly dirZ: number;
  readonly achromatic: boolean;
}

const TONE_ACHROMATIC_CHROMA = 24;
const TONE_DIR_WEIGHT = 1;
const TONE_CHROMA_WEIGHT = 0.02;
const TONE_VALUE_WEIGHT = 0.01;
const TONE_ACHROMATIC_WEIGHT = 2;

function paletteTone(r: number, g: number, b: number): PaletteTone {
  const min = Math.min(r, g, b);
  const max = Math.max(r, g, b);
  const chroma = max - min;
  const inv = chroma > 0 ? 1 / chroma : 0;
  return {
    max,
    chroma,
    dirX: (r - min) * inv,
    dirY: (g - min) * inv,
    dirZ: (b - min) * inv,
    achromatic: chroma < TONE_ACHROMATIC_CHROMA,
  };
}

/**
 * Matches by chroma direction instead of raw RGB. Exposure and highlight
 * clipping push the brightest channels to 255 first, dragging e.g. a pink
 * cell towards white while its hue stays put; comparing direction and chroma
 * keeps that cell classified without lowering the bar for clean scans.
 */
function toneClassifyWith(
  palette: readonly (readonly [number, number, number])[],
): (r: number, g: number, b: number) => number {
  const tones = palette.map(([r, g, b]) => paletteTone(r, g, b));
  return (r, g, b) => {
    const sample = paletteTone(r, g, b);
    let best = 0;
    let bestDist = Infinity;
    for (let p = 0; p < tones.length; p++) {
      const tone = tones[p];
      const valueDelta = (sample.max - tone.max) / 255;
      const chromaDelta = (sample.chroma - tone.chroma) / 255;
      let dist: number;
      if (tone.achromatic) {
        dist =
          TONE_ACHROMATIC_WEIGHT * (sample.chroma / 255) ** 2 +
          TONE_VALUE_WEIGHT * valueDelta * valueDelta;
      } else {
        const dx = sample.dirX - tone.dirX;
        const dy = sample.dirY - tone.dirY;
        const dz = sample.dirZ - tone.dirZ;
        dist =
          TONE_DIR_WEIGHT * (dx * dx + dy * dy + dz * dz) +
          TONE_CHROMA_WEIGHT * chromaDelta * chromaDelta +
          TONE_VALUE_WEIGHT * valueDelta * valueDelta;
      }
      if (dist < bestDist) {
        bestDist = dist;
        best = p;
      }
    }
    return best;
  };
}

/** Chroma that still counts as fully desaturated; JPEG grey keeps a little noise. */
const ACHROMATIC_CHROMA = 16;

/** True when every sampled cell lost its hue to a saturation slider or grey mode. */
function isAchromatic(samples: Float32Array): boolean {
  for (let off = 0; off < samples.length; off += 3) {
    const max = Math.max(samples[off], samples[off + 1], samples[off + 2]);
    const min = Math.min(samples[off], samples[off + 1], samples[off + 2]);
    if (max - min > ACHROMATIC_CHROMA) return false;
  }
  return true;
}

/**
 * Desaturation keeps each palette entry's brightness even though hue is gone,
 * so compare brightness instead of RGB (where grey reads closer to white).
 * Editors disagree on how to collapse a colour to grey, so try the common
 * models: Rec.601, Rec.709 and HSL lightness.
 */
const GREY_MODELS: readonly ((r: number, g: number, b: number) => number)[] = [
  luma,
  (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b,
  (r, g, b) => (Math.max(r, g, b) + Math.min(r, g, b)) / 2,
];

function greyClassifyWith(
  palette: readonly (readonly [number, number, number])[],
  grey: (r: number, g: number, b: number) => number,
): (r: number, g: number, b: number) => number {
  const tones = palette.map(([r, g, b]) => grey(r, g, b));
  return (r, g, b) => {
    const y = grey(r, g, b);
    let best = 0;
    let bestDelta = Infinity;
    for (let i = 0; i < tones.length; i++) {
      const delta = Math.abs(tones[i] - y);
      if (delta < bestDelta) {
        bestDelta = delta;
        best = i;
      }
    }
    return best;
  };
}

/**
 * Clipped chromatic cells are the only signal that hue can recover a custom
 * palette; unrelated palettes must still fail without their own palette.
 */
function hasClippedChroma(samples: Float32Array): boolean {
  for (let off = 0; off < samples.length; off += 3) {
    const r = samples[off];
    const g = samples[off + 1];
    const b = samples[off + 2];
    const max = Math.max(r, g, b);
    if (max >= 252 && max - Math.min(r, g, b) >= 40) return true;
  }
  return false;
}

/**
 * Adapts canonical palette centroids to the observed cell cluster means so
 * systematic colour shifts (yellow bulbs, fluorescent tube spikes) still
 * classify accurately without altering the symbol's grid geometry.
 */
export function adaptiveClassifySymbols(
  samples: Float32Array,
  bits: LatticeBits,
): Uint8Array {
  const count = (samples.length / 3) | 0;
  const canonical = PALETTE_RGB[coloursForBits(bits)];
  const prior =
    paletteOverride && paletteOverride.length === canonical.length ? paletteOverride : canonical;
  const kCount = prior.length;
  const centroids: [number, number, number][] = prior.map(([r, g, b]) => [r, g, b]);
  const symbols = new Uint8Array(count);

  for (let iter = 0; iter < 3; iter++) {
    const sumR = new Float64Array(kCount);
    const sumG = new Float64Array(kCount);
    const sumB = new Float64Array(kCount);
    const counts = new Int32Array(kCount);

    for (let i = 0; i < count; i++) {
      const off = i * 3;
      const r = samples[off];
      const g = samples[off + 1];
      const b = samples[off + 2];
      const idx = nearestPaletteIndex(r, g, b, centroids);
      symbols[i] = idx;
      sumR[idx] += r;
      sumG[idx] += g;
      sumB[idx] += b;
      counts[idx]++;
    }

    for (let k = 0; k < kCount; k++) {
      if (counts[k] >= 2) {
        const inv = 1 / counts[k];
        centroids[k][0] = 0.15 * prior[k][0] + 0.85 * (sumR[k] * inv);
        centroids[k][1] = 0.15 * prior[k][1] + 0.85 * (sumG[k] * inv);
        centroids[k][2] = 0.15 * prior[k][2] + 0.85 * (sumB[k] * inv);
      }
    }
  }

  return symbols;
}

/**
 * Cells that keep modules at `cellScale` relative to a natural grid. Halving
 * module width doubles both dimensions, so the count grows by one over scale².
 */
export function denseCellTarget(naturalCells: number, cellScale?: number): number {
  const scale = Math.max(0.45, Math.min(1, cellScale ?? 1));
  return scale < 1 ? Math.ceil(naturalCells / (scale * scale)) : naturalCells;
}
export function latticeCapacity(
  rows: number,
  cols: number,
  bits: number,
  ecLevel: LatticeEcLevel,
  /** Cells that carry data. A shaped field drops the rest, so capacity follows it. */
  cells = rows * cols,
  /** Leading in-grid reference cells reserved for self-calibrating palettes. */
  reserveCells = 0,
): number {
  const usableCells = Math.max(0, cells - reserveCells);
  const byteCap = Math.floor((usableCells * bits) / 8);
  const ecBytes = EC_BYTES[ecLevel];
  const maxDataPerBlock = MAX_RS_BLOCK - ecBytes;
  const minBlocks = Math.max(1, Math.ceil(byteCap / MAX_RS_BLOCK));
  const maxData = Math.max((minBlocks - 1) * maxDataPerBlock, byteCap - minBlocks * ecBytes);
  return Math.max(0, maxData - HEADER_BYTES);
}

export type BarcodeShape = 'auto' | 'square';

/** Rendered width-to-height target for the rectangle field. */
export const RECT_ASPECT = 2;

export function fitSquareGrid(
  fits: (rows: number, cols: number) => boolean,
  aspect: (rows: number, cols: number) => number,
  limits: {
    readonly maxRows: number;
    readonly maxCols: number;
    readonly evenCols: boolean;
    readonly minRows?: number;
    readonly minCols?: number;
  },
): { rows: number; cols: number } | null {
  let best: { rows: number; cols: number; tier: number; area: number } | null = null;
  const step = limits.evenCols ? 2 : 1;
  const firstRow = Math.max(2, limits.minRows ?? 2);
  const minCol = Math.max(4, limits.minCols ?? 4);
  const firstCol = limits.evenCols && minCol % 2 === 1 ? minCol + 1 : minCol;
  for (let rows = firstRow; rows <= limits.maxRows; rows++) {
    for (let cols = firstCol; cols <= limits.maxCols; cols += step) {
      if (!fits(rows, cols)) continue;
      const error = Math.abs(Math.log(aspect(rows, cols)));
      const tier = error <= 0.05 ? 0 : error <= 0.1 ? 1 : 2;
      const area = rows * cols;
      if (!best || tier < best.tier || (tier === best.tier && area < best.area)) {
        best = { rows, cols, tier, area };
      }
    }
  }
  return best ? { rows: best.rows, cols: best.cols } : null;
}

export const ITEM_TYPES = ['url', 'text', 'vcard', 'tel'] as const;
export type LatticeItemType = (typeof ITEM_TYPES)[number];

export interface LatticeItem {
  readonly type: LatticeItemType;
  readonly text: string;
}

export const FLAG_MULTI = 0x80;
export const MAX_ITEMS = 10;

export function itemPayloadBytes(items: readonly LatticeItem[]): number {
  if (items.length < 1 || items.length > MAX_ITEMS) {
    throw new RangeError(`expected 1-${MAX_ITEMS} items, got ${items.length}`);
  }
  let total = 1;
  for (const item of items) {
    if (typeof item.text !== 'string') throw new TypeError('item text: expected a string');
    const type = ITEM_TYPES.indexOf(item.type);
    if (type < 0) throw new TypeError(`unknown item type ${String(item.type)}`);
    const bytes = new TextEncoder().encode(item.text).length;
    if (bytes > 255) throw new RangeError(`item ${type} is ${bytes} bytes, max 255`);
    total += 2 + bytes;
  }
  return total;
}

function packItems(items: readonly LatticeItem[]): Uint8Array {
  const payload = new Uint8Array(itemPayloadBytes(items));
  payload[0] = items.length;
  let offset = 1;
  for (const item of items) {
    const bytes = new TextEncoder().encode(item.text);
    payload[offset] = ITEM_TYPES.indexOf(item.type);
    payload[offset + 1] = bytes.length;
    payload.set(bytes, offset + 2);
    offset += 2 + bytes.length;
  }
  return payload;
}

function parseItems(payload: Uint8Array): LatticeItem[] | null {
  if (payload.length < 1) return null;
  const count = payload[0];
  if (count < 1 || count > MAX_ITEMS) return null;
  const items: LatticeItem[] = [];
  let offset = 1;
  for (let i = 0; i < count; i++) {
    if (offset + 2 > payload.length) return null;
    const type = ITEM_TYPES[payload[offset]];
    if (!type) return null;
    const length = payload[offset + 1];
    if (offset + 2 + length > payload.length) return null;
    items.push({ type, text: new TextDecoder().decode(payload.subarray(offset + 2, offset + 2 + length)) });
    offset += 2 + length;
  }
  return offset === payload.length ? items : null;
}

export interface LatticePayload {
  readonly codeword: Uint8Array;
  readonly symbols: Uint8Array;
  readonly extraSymbols?: Uint8Array;
  readonly payloadBytes: number;
}

export function preparedPayloadBytes(text: string): number {
  return compressPayload(new TextEncoder().encode(text)).data.length;
}

export function encodeLatticePayload(options: {
  readonly text: string;
  readonly items?: readonly LatticeItem[];
  readonly bits: LatticeBits;
  readonly ecLevel: LatticeEcLevel;
  readonly colours: LatticeColours;
  readonly version: number;
  readonly rows: number;
  readonly cols: number;
  /** 1 marks a cell the field keeps. Absent cells get no symbol and are never drawn. */
  readonly mask?: Uint8Array;
  readonly dualChannel?: boolean;
  readonly extraCells?: number;
  /**
   * Prepends the K palette reference cells (`0..K-1`, with pip bit 0 for
   * dual-channel) directly in front of the header and uses `MAGIC_SELF_CAL`
   * (`0xb0..0xb7`) so any decoder samples exact colours straight off the grid.
   */
  readonly selfCalibrate?: boolean;
}): LatticePayload {
  const {
    text,
    items,
    bits,
    ecLevel,
    colours,
    version,
    rows,
    cols,
    mask,
    dualChannel = false,
    extraCells = 0,
    selfCalibrate = false,
  } = options;
  if (typeof text !== 'string') throw new TypeError('text: expected a string');
  const rawPayload = items ? packItems(items) : new TextEncoder().encode(text);
  const { data: payload, compressed } = compressPayload(rawPayload);
  const multi = items !== undefined;
  const totalBits = bits + (dualChannel ? 1 : 0);
  const totalStates = 1 << totalBits;
  const refCells = selfCalibrate ? colours : 0;
  const ecBytes = EC_BYTES[ecLevel];
  const layout = rsBlockLayout(HEADER_BYTES + payload.length, ecBytes);
  const mainCount = mask ? mask.reduce((sum, bit) => sum + (bit ? 1 : 0), 0) : rows * cols;
  const cellCount = mainCount + extraCells;
  const dataCellCount = cellCount - refCells;
  if (dataCellCount < 0 || Math.ceil((layout.totalBytes * 8) / totalBits) > dataCellCount) {
    throw new RangeError(`payload ${payload.length} byte(s) does not fit ${rows}x${cols} cells`);
  }

  const crc = crc16(payload);
  const header = new Uint8Array(HEADER_BYTES);
  const magicBase = selfCalibrate ? MAGIC_SELF_CAL : MAGIC;
  header[0] =
    magicBase + (compressed ? 1 : 0) + (dualChannel ? 2 : 0) + (extraCells > 0 ? 4 : 0);
  // 0 marks a grid outside the version table; rows/cols carry the real geometry.
  // 2- and 16-colour symbols live in the two high version bits old encoders left at zero.
  const wide = bits === 1 ? 1 : bits === 4 ? 2 : 0;
  header[1] =
    (wide << 5) |
    (bits === 3 ? 1 : 0) |
    (EC_LEVELS.indexOf(ecLevel) << 1) |
    ((version & (wide ? 0x03 : 0x0f)) << 3) |
    (multi ? FLAG_MULTI : 0);
  header[2] = rows;
  header[3] = cols;
  header[4] = (payload.length >> 8) & 0xff;
  header[5] = payload.length & 0xff;
  header[6] = (crc >> 8) & 0xff;
  header[7] = crc & 0xff;

  const data = new Uint8Array(HEADER_BYTES + payload.length);
  data.set(header, 0);
  data.set(payload, HEADER_BYTES);

  const codeword = new Uint8Array(layout.totalBytes);
  let dataOffset = 0;
  let cwOffset = 0;
  for (let b = 0; b < layout.blockCount; b++) {
    const k = layout.baseLen + (b < layout.extra ? 1 : 0);
    const block = rsEncodeBlock(data.subarray(dataOffset, dataOffset + k), ecBytes);
    codeword.set(block, cwOffset);
    dataOffset += k;
    cwOffset += block.length;
  }
  const dataPacked = bytesToSymbols(codeword, totalBits, dataCellCount);
  const filler = getSpatialPermutation(dataCellCount);
  for (let i = Math.ceil((codeword.length * 8) / totalBits); i < dataCellCount; i++) {
    dataPacked[i] = filler[i] % totalStates;
  }
  let packed: Uint8Array;
  if (selfCalibrate) {
    packed = new Uint8Array(cellCount);
    for (let c = 0; c < colours; c++) {
      packed[c] = dualChannel ? (c << 1) | 0 : c;
    }
    packed.set(dataPacked, colours);
  } else {
    packed = dataPacked;
  }
  const mainPacked = packed.subarray(0, mainCount);
  const extraSymbols = extraCells > 0 ? packed.subarray(mainCount) : undefined;
  if (!mask) return { codeword, symbols: mainPacked, extraSymbols, payloadBytes: payload.length };

  const symbols = new Uint8Array(rows * cols);
  let next = 0;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) symbols[i] = mainPacked[next++];
  }
  return { codeword, symbols, extraSymbols, payloadBytes: payload.length };
}

export interface LatticeHeader {
  readonly bits: LatticeBits;
  readonly ecLevel: LatticeEcLevel;
  readonly version: number;
  readonly rows: number;
  readonly cols: number;
  readonly length: number;
  readonly crc: number;
  readonly multi: boolean;
  readonly compressed: boolean;
  readonly dualChannel: boolean;
  readonly interstitial: boolean;
  readonly selfCalibrating?: boolean;
}

export function parseLatticeHeader(bytes: Uint8Array): LatticeHeader | null {
  if (bytes.length < HEADER_BYTES) return null;
  const magicByte = bytes[0];
  const isLegacy = magicByte >= MAGIC && magicByte <= MAGIC_MAX;
  const isSelfCal = magicByte >= MAGIC_SELF_CAL && magicByte <= MAGIC_SELF_CAL_MAX;
  if (!isLegacy && !isSelfCal) return null;
  const magicFlags = magicByte - (isSelfCal ? MAGIC_SELF_CAL : MAGIC);
  const flags = bytes[1];
  const wide = (flags >> 5) & 0x03;
  if (wide === 3) return null;
  return {
    bits: wide === 1 ? 1 : wide === 2 ? 4 : (flags & 1) === 1 ? 3 : 2,
    ecLevel: EC_LEVELS[(flags >> 1) & 3],
    version: (flags >> 3) & (wide ? 0x03 : 0x0f),
    rows: bytes[2],
    cols: bytes[3],
    length: (bytes[4] << 8) | bytes[5],
    crc: (bytes[6] << 8) | bytes[7],
    multi: (flags & FLAG_MULTI) !== 0,
    compressed: (magicFlags & 1) !== 0,
    dualChannel: (magicFlags & 2) !== 0,
    interstitial: (magicFlags & 4) !== 0,
    selfCalibrating: isSelfCal,
  };
}

export interface LatticeDecodeResult {
  readonly text: string;
  readonly items: readonly LatticeItem[];
  readonly version: number;
  readonly rows: number;
  readonly cols: number;
  readonly colours: LatticeColours;
  readonly ecLevel: LatticeEcLevel;
  readonly errorsCorrected: number;
}

export type LatticeOutcome =
  | { readonly ok: true; readonly result: LatticeDecodeResult }
  | { readonly ok: false; readonly reason: string };

export interface LatticeSoftInput {
  /** Runner-up symbol per cell, in the same compacted order as `symbols`. */
  readonly alternatives: Uint8Array;
  /** Positive gap to the runner-up; the smallest margins are tried first. */
  readonly margins: Float32Array;
}

function decodeLatticeBytes(
  bytes: Uint8Array,
  byteCount: number,
  bits: number,
  rows: number,
  cols: number,
  erased?: Uint8Array,
): LatticeOutcome {
  const header = parseLatticeHeader(bytes);
  if (!header) return { ok: false, reason: `bad magic 0x${bytes[0].toString(16)}` };
  const expectedBits = header.bits + (header.dualChannel ? 1 : 0);
  if (expectedBits !== bits) return { ok: false, reason: `header says ${expectedBits} bits/cell` };
  if (header.rows !== rows || header.cols !== cols) {
    return {
      ok: false,
      reason: `grid mismatch header ${header.rows}x${header.cols} image ${rows}x${cols}`,
    };
  }
  const dataLength = HEADER_BYTES + header.length;
  let reason = 'codeword beyond cells';
  const ecCandidates =
    EC_BYTES[header.ecLevel] === LEGACY_EC_BYTES[header.ecLevel]
      ? [EC_BYTES[header.ecLevel]]
      : [EC_BYTES[header.ecLevel], LEGACY_EC_BYTES[header.ecLevel]];
  for (const ecBytes of ecCandidates) {
    const layout = rsBlockLayout(dataLength, ecBytes);
    if (layout.totalBytes > byteCount) continue;

    try {
      const fullData = new Uint8Array(dataLength);
      let dataOffset = 0;
      let cwOffset = 0;
      let errorsCorrected = 0;
      for (let b = 0; b < layout.blockCount; b++) {
        const k = layout.baseLen + (b < layout.extra ? 1 : 0);
        const blockLen = k + ecBytes;
        const blockErasures: number[] = [];
        if (erased) {
          for (let j = 0; j < blockLen; j++) {
            if (erased[cwOffset + j]) blockErasures.push(j);
          }
        }
        const decoded = rsDecodeBlock(bytes.subarray(cwOffset, cwOffset + blockLen), ecBytes, blockErasures);
        fullData.set(decoded.data, dataOffset);
        dataOffset += k;
        cwOffset += blockLen;
        errorsCorrected += decoded.errorsCorrected;
      }
      const payload = fullData.slice(HEADER_BYTES, dataLength);
      if (crc16(payload) !== header.crc) {
        reason = 'crc mismatch';
        continue;
      }
      const decodedPayload = header.compressed ? decompressPayload(payload) : payload;
      if (!decodedPayload) {
        reason = 'bad compressed payload';
        continue;
      }
      const items = header.multi
        ? parseItems(decodedPayload)
        : [{ type: 'text' as const, text: new TextDecoder().decode(decodedPayload) }];
      if (!items) {
        reason = 'bad item table';
        continue;
      }
      return {
        ok: true,
        result: {
          text: items[0].text,
          items,
          version: header.version,
          rows,
          cols,
          colours: coloursForBits(header.bits),
          ecLevel: header.ecLevel,
          errorsCorrected,
        },
      };
    } catch (error) {
      reason = `rs: ${(error as Error).message}`;
    }
  }
  return { ok: false, reason };
}

function selectErasures(
  symbols: Uint8Array,
  bits: number,
  soft: LatticeSoftInput,
  headerCells: number,
  byteCount: number,
  layout: RsBlockLayout,
  ecBytes: number,
  budget: number,
): Uint8Array | null {
  const byteMargin = new Float32Array(byteCount).fill(Infinity);
  for (let i = headerCells; i < symbols.length; i++) {
    const margin = soft.margins[i];
    if (!Number.isFinite(margin)) continue;
    const first = (i * bits) >> 3;
    const last = ((i + 1) * bits - 1) >> 3;
    for (let b = first; b <= last && b < byteCount; b++) {
      if (margin < byteMargin[b]) byteMargin[b] = margin;
    }
  }

  const sample: number[] = [];
  for (let i = headerCells; i < symbols.length; i++) {
    if (Number.isFinite(soft.margins[i])) sample.push(soft.margins[i]);
  }
  if (sample.length === 0) return null;
  sample.sort((a, b) => a - b);
  const median = sample[sample.length >> 1];
  // Only cells clearly worse than the typical cell are worth erasing; erasing
  // confident cells burns parity that unknown errors need.
  const limit = median > 0 ? median * 0.25 : 1;

  const erased = new Uint8Array(byteCount);
  let total = 0;
  let blockOffset = 0;
  for (let b = 0; b < layout.blockCount; b++) {
    const k = layout.baseLen + (b < layout.extra ? 1 : 0);
    const blockLen = k + ecBytes;
    const candidates: number[] = [];
    for (let j = 0; j < blockLen; j++) {
      const pos = blockOffset + j;
      if (byteMargin[pos] < limit) candidates.push(pos);
    }
    candidates.sort((a, b2) => byteMargin[a] - byteMargin[b2]);
    const take = Math.min(budget, candidates.length);
    for (let j = 0; j < take; j++) {
      erased[candidates[j]] = 1;
      total++;
    }
    blockOffset += blockLen;
  }
  return total > 0 ? erased : null;
}

function decodeLatticeSoft(
  symbols: Uint8Array,
  bits: number,
  rows: number,
  cols: number,
  byteCount: number,
  soft: LatticeSoftInput,
): LatticeOutcome | null {
  const header = parseLatticeHeader(symbolsToBytes(symbols, bits, HEADER_BYTES));
  if (!header) return null;
  const expectedBits = header.bits + (header.dualChannel ? 1 : 0);
  if (expectedBits !== bits || header.rows !== rows || header.cols !== cols) return null;
  const ecBytes = EC_BYTES[header.ecLevel];
  const dataLength = HEADER_BYTES + header.length;
  const layout = rsBlockLayout(dataLength, ecBytes);
  if (layout.totalBytes > byteCount) return null;

  const headerCells = Math.ceil((HEADER_BYTES * 8) / bits);
  const bytes = symbolsToBytes(symbols, bits, byteCount);

  // First spend parity on erasures, which cost one byte each.
  for (const budget of [Math.floor(ecBytes / 2), ecBytes]) {
    const erased = selectErasures(symbols, bits, soft, headerCells, byteCount, layout, ecBytes, budget);
    if (!erased) continue;
    const attempt = decodeLatticeBytes(bytes, byteCount, bits, rows, cols, erased);
    if (attempt.ok) return attempt;
  }

  // Then flip the least-confident cells to their runner-up, singly and in pairs.
  const ranked: number[] = [];
  for (let i = headerCells; i < symbols.length; i++) ranked.push(i);
  ranked.sort((a, b) => soft.margins[a] - soft.margins[b]);
  const candidates = Math.min(8, ranked.length);
  const working = symbols.slice();

  for (let k = 0; k < candidates; k++) {
    const index = ranked[k];
    const alternative = soft.alternatives[index];
    if (alternative === symbols[index]) continue;
    working[index] = alternative;
    const attempt = decodeLatticeBytes(
      symbolsToBytes(working, bits, byteCount),
      byteCount,
      bits,
      rows,
      cols,
    );
    working[index] = symbols[index];
    if (attempt.ok) return attempt;
  }

  if (byteCount > 2048) return null;
  for (let a = 0; a < candidates; a++) {
    for (let b = a + 1; b < candidates; b++) {
      const first = ranked[a];
      const second = ranked[b];
      const firstAlt = soft.alternatives[first];
      const secondAlt = soft.alternatives[second];
      if (firstAlt === symbols[first] || secondAlt === symbols[second]) continue;
      working[first] = firstAlt;
      working[second] = secondAlt;
      const attempt = decodeLatticeBytes(
        symbolsToBytes(working, bits, byteCount),
        byteCount,
        bits,
        rows,
        cols,
      );
      working[first] = symbols[first];
      working[second] = symbols[second];
      if (attempt.ok) return attempt;
    }
  }
  return null;
}

export function decodeLattice(
  symbols: Uint8Array,
  bits: number,
  rows: number,
  cols: number,
  soft?: LatticeSoftInput,
): LatticeOutcome {
  const byteCount = Math.floor((symbols.length * bits) / 8);
  if (byteCount < HEADER_BYTES) return { ok: false, reason: 'not enough cells' };
  const bytes = symbolsToBytes(symbols, bits, byteCount);
  const outcome = decodeLatticeBytes(bytes, byteCount, bits, rows, cols);
  if (outcome.ok || !soft) return outcome;
  if (!outcome.reason.startsWith('rs:') && outcome.reason !== 'crc mismatch') return outcome;
  return decodeLatticeSoft(symbols, bits, rows, cols, byteCount, soft) ?? outcome;
}

/**
 * The header stores no palette, so a reader must know the colours the symbol
 * was printed with. When it does, classifying against that exact palette beats
 * guessing from the canonical one, which collapses close colours. Preset
 * palettes are nested (the 2- and 4-colour lists are prefixes of the 8-colour
 * one), so a reader given the 8-colour preset also decodes lower depths.
 */
let paletteOverride: readonly (readonly [number, number, number])[] | null = null;
let overrideOnly = false;
let blindPaletteFallback = false;
let cachedCandidates: PaletteCandidate[] | null = null;
const hexRgbCache = new Map<string, readonly [number, number, number]>();

function cachedHexToRgb(hex: string): readonly [number, number, number] {
  let rgb = hexRgbCache.get(hex);
  if (!rgb) {
    rgb = hexToRgb(hex);
    hexRgbCache.set(hex, rgb);
  }
  return rgb;
}

export function withPaletteOverride<T>(
  palette: readonly string[] | undefined,
  run: () => T,
  onlyOverride = false,
): T {
  const count = palette?.length;
  if (!palette || (count !== 2 && count !== 4 && count !== 8 && count !== 16)) return run();
  const previous = paletteOverride;
  const prevOnly = overrideOnly;
  const prevCandidates = cachedCandidates;
  paletteOverride = palette.map(cachedHexToRgb);
  overrideOnly = onlyOverride;
  cachedCandidates = null;
  try {
    return run();
  } finally {
    paletteOverride = previous;
    overrideOnly = prevOnly;
    cachedCandidates = prevCandidates;
  }
}

/**
 * Enables deterministic k-means++ blind palette recovery for a single final
 * fallback pass after preset palettes have already missed. Keeps normal and
 * fast preset scans free of clustering overhead.
 */
export function withBlindPaletteFallback<T>(run: () => T): T {
  const prev = blindPaletteFallback;
  blindPaletteFallback = true;
  try {
    return run();
  } finally {
    blindPaletteFallback = prev;
  }
}

export function isBlindPaletteActive(): boolean {
  return blindPaletteFallback && !overrideOnly && !isFastScanActive();
}

/**
 * A wrong candidate grid always fails `decodeLattice` at its header checks, so
 * grade only the header cells before classifying the whole grid. This keeps a
 * miss cheap when the decoder is trying the wrong lattice geometry.
 */
export const MAX_HEADER_CELLS = HEADER_BYTES * 8 + 16;

const headerSymScratch = new Uint8Array(MAX_HEADER_CELLS);

function headerMatches(
  classify: (index: number) => number,
  bits: number,
  rows: number,
  cols: number,
  requireSelfCal = false,
): boolean {
  const cellCount = Math.ceil((HEADER_BYTES * 8) / bits);
  for (let i = 0; i < cellCount; i++) headerSymScratch[i] = classify(i);
  const header = parseLatticeHeader(symbolsToBytes(headerSymScratch, bits, HEADER_BYTES));
  return (
    header !== null &&
    (!requireSelfCal || header.selfCalibrating === true) &&
    header.bits + (header.dualChannel ? 1 : 0) === bits &&
    header.rows === rows &&
    header.cols === cols
  );
}

function readSelfCalPalette(samples: Float32Array, count: number): (readonly [number, number, number])[] {
  const palette: (readonly [number, number, number])[] = new Array(count);
  for (let i = 0; i < count; i++) {
    const off = i * 3;
    palette[i] = [samples[off], samples[off + 1], samples[off + 2]];
  }
  return palette;
}

/**
 * Checks whether any active palette candidate produces a matching header from
 * just the leading header cells so wrong grids/geometries avoid full sampling.
 * Tries self-calibrating `0..K-1` reference cells first (`< 0.1ms`, zero presets).
 */
export function headerMatchesAnyCandidate(
  headerSamples: Float32Array,
  rows: number,
  cols: number,
): boolean {
  if (isBlindPaletteActive()) return true;
  const sampleCount = (headerSamples.length / 3) | 0;
  if (sampleCount === 0) return false;
  for (const bits of LATTICE_BITS_ORDER) {
    const refCount = coloursForBits(bits);
    const needed = refCount + Math.ceil((HEADER_BYTES * 8) / bits);
    if (sampleCount < needed) continue;
    const palette = readSelfCalPalette(headerSamples, refCount);
    const matched = headerMatches(
      (i) => {
        const off = (refCount + i) * 3;
        return nearestPaletteIndex(headerSamples[off], headerSamples[off + 1], headerSamples[off + 2], palette);
      },
      bits,
      rows,
      cols,
      true,
    );
    if (matched) return true;
  }
  const candidates = buildPaletteCandidates();
  for (const { bits, palette } of candidates) {
    const needed = Math.ceil((HEADER_BYTES * 8) / bits);
    if (sampleCount < needed) continue;
    const matched = headerMatches(
      (i) => {
        const off = i * 3;
        return nearestPaletteIndex(headerSamples[off], headerSamples[off + 1], headerSamples[off + 2], palette);
      },
      bits,
      rows,
      cols,
    );
    if (matched) return true;
  }
  return false;
}

/**
 * Dual-channel counterpart to `headerMatchesAnyCandidate`. Only the leading
 * `ceil(64 / (bits + 1))` cells (plus `K` reference cells for self-calibrating
 * symbols) need ring+pip sampling to reject a miss.
 */
export function headerMatchesAnyDualCandidate(
  headerRing: Float32Array,
  headerCenterLuma: Float32Array,
  rows: number,
  cols: number,
): boolean {
  if (isBlindPaletteActive()) return true;
  const sampleCount = headerCenterLuma.length;
  if (sampleCount === 0) return false;
  for (const bits of LATTICE_BITS_ORDER) {
    const refCount = coloursForBits(bits);
    const totalBits = bits + 1;
    const needed = refCount + Math.ceil((HEADER_BYTES * 8) / totalBits);
    if (sampleCount < needed) continue;
    const palette = readSelfCalPalette(headerRing, refCount);
    const matched = headerMatches(
      (i) => {
        const cell = refCount + i;
        const off = cell * 3;
        const r = headerRing[off];
        const g = headerRing[off + 1];
        const b = headerRing[off + 2];
        const pip = Math.abs(headerCenterLuma[cell] - luma(r, g, b)) > 55 ? 1 : 0;
        return (nearestPaletteIndex(r, g, b, palette) << 1) | pip;
      },
      totalBits,
      rows,
      cols,
      true,
    );
    if (matched) return true;
  }
  const candidates = buildPaletteCandidates();
  for (const { bits, palette } of candidates) {
    const totalBits = bits + 1;
    const needed = Math.ceil((HEADER_BYTES * 8) / totalBits);
    if (sampleCount < needed) continue;
    const matched = headerMatches(
      (i) => {
        const off = i * 3;
        const r = headerRing[off];
        const g = headerRing[off + 1];
        const b = headerRing[off + 2];
        const pip = Math.abs(headerCenterLuma[i] - luma(r, g, b)) > 55 ? 1 : 0;
        return (nearestPaletteIndex(r, g, b, palette) << 1) | pip;
      },
      totalBits,
      rows,
      cols,
    );
    if (matched) return true;
  }
  return false;
}

interface PaletteCandidate {
  readonly bits: LatticeBits;
  readonly palette: readonly (readonly [number, number, number])[];
}

function samePalette(
  a: readonly (readonly [number, number, number])[],
  b: readonly (readonly [number, number, number])[],
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i][0] !== b[i][0] || a[i][1] !== b[i][1] || a[i][2] !== b[i][2]) return false;
  }
  return true;
}

function buildPaletteCandidates(): PaletteCandidate[] {
  if (cachedCandidates) return cachedCandidates;
  const candidates: PaletteCandidate[] = [];
  if (paletteOverride) {
    // A preset's 2- and 4-colour lists are prefixes of its wider list, so try
    // every shorter depth the supplied palette can represent.
    for (const count of [16, 8, 4, 2] as const) {
      if (count > paletteOverride.length) continue;
      candidates.push({
        bits: bitsForColours(count),
        palette: count === paletteOverride.length ? paletteOverride : paletteOverride.slice(0, count),
      });
    }
  }
  if (!overrideOnly) {
    for (const bits of LATTICE_BITS_ORDER) {
      const canonical = PALETTE_RGB[coloursForBits(bits)];
      if (candidates.some((entry) => entry.bits === bits && samePalette(entry.palette, canonical))) {
        continue;
      }
      candidates.push({ bits, palette: canonical });
    }
  }
  cachedCandidates = candidates;
  return candidates;
}

/**
 * Classifies sampled cell colours at each supported colour depth and returns
 * the first payload whose header agrees. Direct classification keeps clean
 * scans fast; adaptive classification only runs when every depth misses.
 */
export function decodeSamples(
  samples: Float32Array,
  rows: number,
  cols: number,
  useAdaptive = true,
): LatticeOutcome {
  if (samples.length === 0) return { ok: false, reason: 'no cells' };
  const candidates = buildPaletteCandidates();

  const decodeWith = (
    classify: (index: number) => number,
    bits: LatticeBits,
  ): LatticeOutcome | null => {
    if (!headerMatches(classify, bits, rows, cols)) return null;
    const symbols = new Uint8Array(samples.length / 3);
    for (let i = 0; i < symbols.length; i++) symbols[i] = classify(i);
    return decodeLattice(symbols, bits, rows, cols);
  };

  const decodeDirect = (
    palette: readonly (readonly [number, number, number])[],
    bits: LatticeBits,
  ): LatticeOutcome | null => {
    // Grade only the header cells first so rejected candidates skip full-grid
    // allocations and runner-up margin sorting.
    const classifyFast = (index: number) => {
      const offset = index * 3;
      return nearestPaletteIndex(samples[offset], samples[offset + 1], samples[offset + 2], palette);
    };
    if (!headerMatches(classifyFast, bits, rows, cols)) return null;
    const count = samples.length / 3;
    const symbols = new Uint8Array(count);
    const alternatives = new Uint8Array(count);
    const margins = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const offset = i * 3;
      const m = nearestPaletteMatch(samples[offset], samples[offset + 1], samples[offset + 2], palette);
      symbols[i] = m.index;
      alternatives[i] = m.second;
      margins[i] = m.margin;
    }
    return decodeLattice(symbols, bits, rows, cols, { alternatives, margins });
  };

  let last: LatticeOutcome = { ok: false, reason: 'no decode' };
  // Fast self-calibrating path (MAGIC_SELF_CAL 0xb0..0xb7): cells 0..K-1 hold
  // the exact palette in slot order, so any custom palette/lighting decodes in
  // one pass with zero preset lookup or clustering.
  const totalSamples = (samples.length / 3) | 0;
  for (const bits of LATTICE_BITS_ORDER) {
    const refCount = coloursForBits(bits);
    const headerCells = Math.ceil((HEADER_BYTES * 8) / bits);
    if (totalSamples < refCount + headerCells) continue;
    const palette = readSelfCalPalette(samples, refCount);
    const classifyFast = (index: number) => {
      const off = (refCount + index) * 3;
      return nearestPaletteIndex(samples[off], samples[off + 1], samples[off + 2], palette);
    };
    if (!headerMatches(classifyFast, bits, rows, cols, true)) continue;
    const dataCount = totalSamples - refCount;
    const symbols = new Uint8Array(dataCount);
    const alternatives = new Uint8Array(dataCount);
    const margins = new Float32Array(dataCount);
    for (let i = 0; i < dataCount; i++) {
      const off = (refCount + i) * 3;
      const m = nearestPaletteMatch(samples[off], samples[off + 1], samples[off + 2], palette);
      symbols[i] = m.index;
      alternatives[i] = m.second;
      margins[i] = m.margin;
    }
    const selfCalOutcome = decodeLattice(symbols, bits, rows, cols, { alternatives, margins });
    if (selfCalOutcome.ok) return selfCalOutcome;
    last = selfCalOutcome;
  }
  // During blind fallback, preset/grey/tone/adaptive passes already missed on
  // the same frame — jump straight to clustered variants to avoid double work.
  if (isBlindPaletteActive()) {
    for (const bits of LATTICE_BITS_ORDER) {
      const variants = clusterPaletteVariants(samples, coloursForBits(bits));
      for (const clustered of variants) {
        const outcome = decodeDirect(clustered, bits);
        if (outcome?.ok) return outcome;
        if (outcome) last = outcome;
      }
    }
    return last;
  }
  for (const { bits, palette } of candidates) {
    const direct = decodeDirect(palette, bits);
    if (direct?.ok) return direct;
    if (direct) last = direct;
  }
  // A fully desaturated symbol keeps only the palette's brightness ladder.
  if (isAchromatic(samples)) {
    for (const grey of GREY_MODELS) {
      for (const { bits, palette } of candidates) {
        const nearest = greyClassifyWith(palette, grey);
        const outcome = decodeWith((index) => {
          const offset = index * 3;
          return nearest(samples[offset], samples[offset + 1], samples[offset + 2]);
        }, bits);
        if (outcome?.ok) return outcome;
        if (outcome) last = outcome;
      }
    }
  }
  // Tone matching is a highlight-clipping recovery: a clipped chromatic cell
  // keeps its hue even after the channels saturate.
  if (hasClippedChroma(samples)) {
    const toneClassify = (palette: readonly (readonly [number, number, number])[]) => {
      const nearest = toneClassifyWith(palette);
      return (index: number) => {
        const offset = index * 3;
        return nearest(samples[offset], samples[offset + 1], samples[offset + 2]);
      };
    };
    for (const { bits, palette } of candidates) {
      const tone = decodeWith(toneClassify(palette), bits);
      if (tone?.ok) return tone;
      if (tone) last = tone;
    }
  }
  if (!useAdaptive) return last;
  for (const bits of LATTICE_BITS_ORDER) {
    const adaptive = decodeLattice(adaptiveClassifySymbols(samples, bits), bits, rows, cols);
    if (adaptive.ok) return adaptive;
    last = adaptive;
  }
  return last;
}

const KERNEL_OFFSETS: readonly number[] = [
  -1, 0, 1, 0, 0, -1, 0, 1, -1, -1, -1, 1, 1, -1, 1, 1,
];

/**
 * Samples a dual-channel cell's 4-point ring colour and highest-contrast
 * center pip luma directly into output arrays with zero heap allocations.
 */
export function sampleRingAndCenterInto(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  ringRadius: number,
  sampleRadius: number,
  black: RgbRef,
  invSpanR: number,
  invSpanG: number,
  invSpanB: number,
  ringOut: Float32Array,
  centerLumaOut: Float32Array,
  idx: number,
): void {
  sampleDisk(rgba, width, height, cx + ringRadius, cy, sampleRadius);
  let sumR = diskR;
  let sumG = diskG;
  let sumB = diskB;
  sampleDisk(rgba, width, height, cx - ringRadius, cy, sampleRadius);
  sumR += diskR;
  sumG += diskG;
  sumB += diskB;
  sampleDisk(rgba, width, height, cx, cy + ringRadius, sampleRadius);
  sumR += diskR;
  sumG += diskG;
  sumB += diskB;
  sampleDisk(rgba, width, height, cx, cy - ringRadius, sampleRadius);
  sumR += diskR;
  sumG += diskG;
  sumB += diskB;
  const r = (sumR * 0.25 - black.r) * invSpanR;
  const g = (sumG * 0.25 - black.g) * invSpanG;
  const b = (sumB * 0.25 - black.b) * invSpanB;
  const off = idx * 3;
  ringOut[off] = r;
  ringOut[off + 1] = g;
  ringOut[off + 2] = b;

  const ringLuma = 0.299 * r + 0.587 * g + 0.114 * b;
  sampleDisk(rgba, width, height, cx, cy, Math.max(1, sampleRadius * 0.8));
  let centerLuma =
    0.299 * (diskR - black.r) * invSpanR +
    0.587 * (diskG - black.g) * invSpanG +
    0.114 * (diskB - black.b) * invSpanB;
  let contrast = Math.abs(centerLuma - ringLuma);
  const probe = Math.max(1.5, ringRadius * 0.35);
  const probeRadius = Math.max(1, sampleRadius * 0.35);
  for (let k = 0; k < KERNEL_OFFSETS.length; k += 2) {
    sampleDisk(
      rgba,
      width,
      height,
      cx + KERNEL_OFFSETS[k] * probe,
      cy + KERNEL_OFFSETS[k + 1] * probe,
      probeRadius,
    );
    const l =
      0.299 * (diskR - black.r) * invSpanR +
      0.587 * (diskG - black.g) * invSpanG +
      0.114 * (diskB - black.b) * invSpanB;
    const diff = Math.abs(l - ringLuma);
    if (diff > contrast) {
      contrast = diff;
      centerLuma = l;
    }
  }
  centerLumaOut[idx] = centerLuma;
}

export interface SampleScale {
  readonly black: RgbRef;
  readonly invSpanR: number;
  readonly invSpanG: number;
  readonly invSpanB: number;
}

const IDENTITY_BLACK: RgbRef = { r: 0, g: 0, b: 0 };
const MIN_NORM_LUMA_SPAN = 40;
const MIN_NORM_CHANNEL_SPAN = 40;

/**
 * Computes safe per-channel linear normalization from `[black, white]` to `[0, 255]`.
 * Falls back to identity `[0..255]` when the theme is inverted (`luma(white) <= luma(black)`)
 * or when a chromatic finder/background collapses a channel span, preventing `255x` blow-up.
 */
export function resolveSampleScale(black: RgbRef, white: RgbRef): SampleScale {
  const lumaSpan = luma(white.r, white.g, white.b) - luma(black.r, black.g, black.b);
  if (lumaSpan < MIN_NORM_LUMA_SPAN) {
    return { black: IDENTITY_BLACK, invSpanR: 1, invSpanG: 1, invSpanB: 1 };
  }
  const spanR = white.r - black.r;
  const spanG = white.g - black.g;
  const spanB = white.b - black.b;
  if (
    spanR < MIN_NORM_CHANNEL_SPAN ||
    spanG < MIN_NORM_CHANNEL_SPAN ||
    spanB < MIN_NORM_CHANNEL_SPAN
  ) {
    return { black: IDENTITY_BLACK, invSpanR: 1, invSpanG: 1, invSpanB: 1 };
  }
  return {
    black,
    invSpanR: 255 / spanR,
    invSpanG: 255 / spanG,
    invSpanB: 255 / spanB,
  };
}

export function sampleRingAndCenter(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  ringRadius: number,
  sampleRadius: number,
  black: RgbRef,
  white: RgbRef,
): { readonly r: number; readonly g: number; readonly b: number; readonly centerLuma: number } {
  const scale = resolveSampleScale(black, white);
  const ring = new Float32Array(3);
  const center = new Float32Array(1);
  sampleRingAndCenterInto(
    rgba,
    width,
    height,
    cx,
    cy,
    ringRadius,
    sampleRadius,
    scale.black,
    scale.invSpanR,
    scale.invSpanG,
    scale.invSpanB,
    ring,
    center,
    0,
  );
  return { r: ring[0], g: ring[1], b: ring[2], centerLuma: center[0] };
}

export function compactLumas(lumas: Float32Array, mask: Uint8Array): Float32Array {
  let kept = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i]) kept++;
  const out = new Float32Array(kept);
  let write = 0;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) out[write++] = lumas[i];
  }
  return out;
}

export function decodeDualSamples(
  ringSamples: Float32Array,
  centerLumas: Float32Array,
  rows: number,
  cols: number,
  useAdaptive = true,
): LatticeOutcome {
  const count = centerLumas.length;
  if (count === 0) return { ok: false, reason: 'no cells' };
  const candidates = buildPaletteCandidates();
  const pipBits = new Uint8Array(count);
  const ringLumas = new Float32Array(count);
  let readyCount = 0;
  const ensurePips = (needed: number) => {
    const limit = Math.min(count, needed);
    for (let i = readyCount; i < limit; i++) {
      const off = i * 3;
      const ringLuma = luma(ringSamples[off], ringSamples[off + 1], ringSamples[off + 2]);
      ringLumas[i] = ringLuma;
      pipBits[i] = Math.abs(centerLumas[i] - ringLuma) > 55 ? 1 : 0;
    }
    if (limit > readyCount) readyCount = limit;
  };
  const combine = (colourSyms: Uint8Array): Uint8Array => {
    ensurePips(count);
    const out = new Uint8Array(count);
    for (let i = 0; i < count; i++) out[i] = (colourSyms[i] << 1) | pipBits[i];
    return out;
  };
  let last: LatticeOutcome = { ok: false, reason: 'no dual decode' };
  // Fast self-calibrating dual-channel path (MAGIC_SELF_CAL 0xb0..0xb7).
  for (const bits of LATTICE_BITS_ORDER) {
    const refCount = coloursForBits(bits);
    const totalBits = bits + 1;
    const headerCells = Math.ceil((HEADER_BYTES * 8) / totalBits);
    if (count < refCount + headerCells) continue;
    ensurePips(refCount + headerCells);
    const palette = readSelfCalPalette(ringSamples, refCount);
    const classifyFast = (index: number) => {
      const cell = refCount + index;
      const off = cell * 3;
      return (nearestPaletteIndex(ringSamples[off], ringSamples[off + 1], ringSamples[off + 2], palette) << 1) | pipBits[cell];
    };
    if (!headerMatches(classifyFast, totalBits, rows, cols, true)) continue;
    ensurePips(count);
    const dataCount = count - refCount;
    const symbols = new Uint8Array(dataCount);
    const alternatives = new Uint8Array(dataCount);
    const margins = new Float32Array(dataCount);
    for (let i = 0; i < dataCount; i++) {
      const cell = refCount + i;
      const off = cell * 3;
      const match = nearestPaletteMatch(ringSamples[off], ringSamples[off + 1], ringSamples[off + 2], palette);
      const pip = pipBits[cell];
      const pipMargin = Math.abs(Math.abs(centerLumas[cell] - ringLumas[cell]) - 55);
      const colourMargin = match.margin / 625;
      symbols[i] = (match.index << 1) | pip;
      alternatives[i] =
        colourMargin <= pipMargin
          ? (match.second << 1) | pip
          : (match.index << 1) | (pip ^ 1);
      margins[i] = Math.min(colourMargin, pipMargin);
    }
    const selfCalOutcome = decodeLattice(symbols, totalBits, rows, cols, { alternatives, margins });
    if (selfCalOutcome.ok) return selfCalOutcome;
    last = selfCalOutcome;
  }
  if (isBlindPaletteActive()) {
    for (const bits of LATTICE_BITS_ORDER) {
      const variants = clusterPaletteVariants(ringSamples, coloursForBits(bits));
      const totalBits = bits + 1;
      ensurePips(Math.ceil((HEADER_BYTES * 8) / totalBits));
      for (const clustered of variants) {
        const classifyColour = (index: number) => {
          const off = index * 3;
          return nearestPaletteIndex(ringSamples[off], ringSamples[off + 1], ringSamples[off + 2], clustered);
        };
        if (!headerMatches((i) => (classifyColour(i) << 1) | pipBits[i], totalBits, rows, cols)) continue;
        const colourSyms = new Uint8Array(count);
        for (let i = 0; i < count; i++) colourSyms[i] = classifyColour(i);
        const outcome = decodeLattice(combine(colourSyms), totalBits, rows, cols);
        if (outcome.ok) return outcome;
        if (outcome) last = outcome;
      }
    }
    return last;
  }
  const decodeDirect = (
    palette: readonly (readonly [number, number, number])[],
    bits: LatticeBits,
  ): LatticeOutcome | null => {
    const totalBits = bits + 1;
    ensurePips(Math.ceil((HEADER_BYTES * 8) / totalBits));
    const classifyFast = (i: number) => {
      const off = i * 3;
      return (nearestPaletteIndex(ringSamples[off], ringSamples[off + 1], ringSamples[off + 2], palette) << 1) | pipBits[i];
    };
    if (!headerMatches(classifyFast, totalBits, rows, cols)) return null;
    ensurePips(count);
    const symbols = new Uint8Array(count);
    const alternatives = new Uint8Array(count);
    const margins = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const off = i * 3;
      const match = nearestPaletteMatch(ringSamples[off], ringSamples[off + 1], ringSamples[off + 2], palette);
      const pip = pipBits[i];
      const pipMargin = Math.abs(Math.abs(centerLumas[i] - ringLumas[i]) - 55);
      // Compare the colour gap and the pip gap in roughly the same units: 25
      // RGB steps are as uncertain as 5 luma steps around the pip threshold.
      const colourMargin = match.margin / 625;
      symbols[i] = (match.index << 1) | pip;
      alternatives[i] =
        colourMargin <= pipMargin
          ? (match.second << 1) | pip
          : (match.index << 1) | (pip ^ 1);
      margins[i] = Math.min(colourMargin, pipMargin);
    }
    return decodeLattice(symbols, totalBits, rows, cols, { alternatives, margins });
  };
  for (const { bits, palette } of candidates) {
    const direct = decodeDirect(palette, bits);
    if (direct?.ok) return direct;
    if (direct) last = direct;
  }
  if (isAchromatic(ringSamples)) {
    for (const model of GREY_MODELS) {
      for (const { bits, palette } of candidates) {
        const totalBits = bits + 1;
        ensurePips(Math.ceil((HEADER_BYTES * 8) / totalBits));
        const nearest = greyClassifyWith(palette, model);
        const classifyColour = (index: number) => {
          const off = index * 3;
          return nearest(ringSamples[off], ringSamples[off + 1], ringSamples[off + 2]);
        };
        if (!headerMatches((i) => (classifyColour(i) << 1) | pipBits[i], totalBits, rows, cols)) continue;
        const colourSyms = new Uint8Array(count);
        for (let i = 0; i < count; i++) colourSyms[i] = classifyColour(i);
        const grey = decodeLattice(combine(colourSyms), totalBits, rows, cols);
        if (grey.ok) return grey;
        last = grey;
      }
    }
  }
  if (hasClippedChroma(ringSamples)) {
    for (const { bits, palette } of candidates) {
      const totalBits = bits + 1;
      ensurePips(Math.ceil((HEADER_BYTES * 8) / totalBits));
      const nearest = toneClassifyWith(palette);
      const classifyColour = (index: number) => {
        const off = index * 3;
        return nearest(ringSamples[off], ringSamples[off + 1], ringSamples[off + 2]);
      };
      if (!headerMatches((i) => (classifyColour(i) << 1) | pipBits[i], totalBits, rows, cols)) continue;
      const colourSyms = new Uint8Array(count);
      for (let i = 0; i < count; i++) colourSyms[i] = classifyColour(i);
      const tone = decodeLattice(combine(colourSyms), totalBits, rows, cols);
      if (tone.ok) return tone;
      last = tone;
    }
  }
  if (!useAdaptive) return last;
  for (const bits of LATTICE_BITS_ORDER) {
    const adaptive = decodeLattice(combine(adaptiveClassifySymbols(ringSamples, bits)), bits + 1, rows, cols);
    if (adaptive.ok) return adaptive;
    last = adaptive;
  }
  return last;
}

export interface CornerPoint {
  readonly x: number;
  readonly y: number;
}

export interface LocatedFrame {
  readonly luma: Uint8Array;
  readonly darkThreshold: number;
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly frameThickness: number;
  readonly innerX: number;
  readonly innerY: number;
  readonly innerW: number;
  readonly innerH: number;
  readonly white: RgbRef;
  readonly black: RgbRef;
  readonly finderKind?: 'corner-l' | 'solid';
  /** Legacy-layout signal: corner pockets carry a finder pip. Absent/falsy on dotless symbols. */
  readonly finderPip?: boolean;
  readonly corners?: {
    readonly tl: CornerPoint;
    readonly tr: CornerPoint;
    readonly bl: CornerPoint;
    readonly br: CornerPoint;
  };
}

export const CORNER_L_THICK_RATIO = 0.55;

export function roundedPolygonPath(
  pts: readonly (readonly [number, number])[],
  t = 0.18,
): string {
  const f = (v: number) => `${+v.toFixed(3)}`;
  const n = pts.length;
  const lerp = (a: readonly [number, number], b: readonly [number, number], k: number): [number, number] => [
    a[0] + (b[0] - a[0]) * k,
    a[1] + (b[1] - a[1]) * k,
  ];
  const parts: string[] = [];
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n];
    const curr = pts[i];
    const next = pts[(i + 1) % n];
    const p1 = lerp(curr, prev, t);
    const p2 = lerp(curr, next, t);
    parts.push(i === 0 ? `M${f(p1[0])},${f(p1[1])}` : `L${f(p1[0])},${f(p1[1])}`);
    parts.push(`Q${f(curr[0])},${f(curr[1])} ${f(p2[0])},${f(p2[1])}`);
  }
  return parts.join('') + 'Z';
}

export const DEFAULT_LATTICE_CELL_RADIUS = 0.5;

export function latticeCornerFactor(base: number, radius = DEFAULT_LATTICE_CELL_RADIUS): number {
  const r = Math.max(0, Math.min(1, radius));
  return Math.max(0.02, Math.min(0.6, (base * r) / DEFAULT_LATTICE_CELL_RADIUS));
}

function escapeXmlText(value: string): string {
  return value.replace(/[&<>"']/g, (ch) =>
    ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '"' ? '&quot;' : '&apos;',
  );
}

/**
 * The plaque covers live cells, so the covered symbols must stay inside the
 * Reed-Solomon budget — the studio only offers a monogram at Q or H.
 */
export function renderLatticeLogo(options: {
  readonly text?: string;
  readonly cx: number;
  readonly cy: number;
  readonly boxWidth: number;
  readonly boxHeight: number;
  readonly background: string;
  readonly color: string;
}): string {
  const label = (options.text ?? '').trim().slice(0, 3);
  if (!label) return '';
  const size = Math.min(options.boxWidth, options.boxHeight) * 0.22;
  if (size < 12) return '';
  const f = (v: number) => `${+v.toFixed(3)}`;
  const x = options.cx - size / 2;
  const y = options.cy - size / 2;
  return (
    `<rect x="${f(x)}" y="${f(y)}" width="${f(size)}" height="${f(size)}" rx="${f(size * 0.16)}" fill="${options.background}" stroke="${options.color}" stroke-width="${f(size * 0.05)}"/>` +
    `<text x="${f(options.cx)}" y="${f(options.cy + size * 0.19)}" fill="${options.color}" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="${f(size * 0.52)}" text-anchor="middle">${escapeXmlText(label)}</text>`
  );
}

export function renderCenteredModuleShape(
  cx: number,
  cy: number,
  half: number,
  fill: string,
  shape: LatticeCellStyle,
  style: 'sharp' | 'rounded' | 'inset' = 'sharp',
  cellRadius?: number,
): string | null {
  const f = (v: number) => `${+v.toFixed(3)}`;
  const h = style === 'inset' ? half * 0.96 : half;
  const roundFactor = latticeCornerFactor(0.22, cellRadius);

  const emitPoly = (pts: readonly (readonly [number, number])[]) =>
    style === 'rounded'
      ? `<path d="${roundedPolygonPath(pts, roundFactor)}" fill="${fill}"/>`
      : `<polygon points="${pts.map(([px, py]) => `${f(px)},${f(py)}`).join(' ')}" fill="${fill}"/>`;

  if (shape === 'dot') {
    const r = style === 'inset' ? h * 0.92 : h * 0.96;
    return `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}" fill="${fill}"/>`;
  }
  if (shape === 'diamond') {
    const r = h;
    return emitPoly([[cx, cy - r], [cx + r, cy], [cx, cy + r], [cx - r, cy]]);
  }
  if (shape === 'octagon') {
    const k = h * 0.414;
    return emitPoly([
      [cx - k, cy - h], [cx + k, cy - h],
      [cx + h, cy - k], [cx + h, cy + k],
      [cx + k, cy + h], [cx - k, cy + h],
      [cx - h, cy + k], [cx - h, cy - k],
    ]);
  }
  if (shape === 'star') {
    const pts: [number, number][] = [];
    for (let i = 0; i < 8; i++) {
      const angle = (i * Math.PI) / 4 - Math.PI / 2;
      const rad = i % 2 === 0 ? h * 1.04 : h * 0.56;
      pts.push([cx + Math.cos(angle) * rad, cy + Math.sin(angle) * rad]);
    }
    return emitPoly(pts);
  }
  if (shape === 'squircle') {
    const pts: [number, number][] = [
      [cx - h, cy - h],
      [cx + h, cy - h],
      [cx + h, cy + h],
      [cx - h, cy + h],
    ];
    const t = style === 'sharp' ? 0.24 : style === 'rounded' ? Math.max(0.28, roundFactor) : 0.28;
    return `<path d="${roundedPolygonPath(pts, t)}" fill="${fill}"/>`;
  }
  if (shape === 'cross') {
    const arm = h * 0.42;
    const len = h * 0.96;
    const pts: [number, number][] = [
      [cx - arm, cy - len], [cx + arm, cy - len],
      [cx + arm, cy - arm], [cx + len, cy - arm],
      [cx + len, cy + arm], [cx + arm, cy + arm],
      [cx + arm, cy + len], [cx - arm, cy + len],
      [cx - arm, cy + arm], [cx - len, cy + arm],
      [cx - len, cy - arm], [cx - arm, cy - arm],
    ];
    return emitPoly(pts);
  }
  return null;
}

export function wrapSvgWithPlate(options: {
  readonly width: number;
  readonly height: number;
  readonly background: string;
  readonly innerSvg: string;
  readonly pixelSize?: number;
  readonly dataAttr: string;
  readonly plate?: LatticePlate;
}): string {
  const { width, height, background, innerSvg, pixelSize, dataAttr, plate } = options;
  const f = (v: number) => `${+v.toFixed(3)}`;
  // Finder arms and timing bars can sit outside the shaped plate path, so every
  // canvas paints its own plate colour instead of leaving the page showing.
  const backgroundRect = (x: number, y: number, w: number, h: number) =>
    `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" fill="${background}" data-qrafix-background="true"/>`;

  if (!plate || plate.viewBox.width <= 0 || plate.viewBox.height <= 0) {
    const size = pixelSize
      ? ` width="${pixelSize}" height="${f((pixelSize * height) / width)}"`
      : '';
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${f(width)} ${f(height)}"${size} ${dataAttr}>` +
      backgroundRect(0, 0, width, height) +
      innerSvg +
      '</svg>'
    );
  }

  const box = plate.viewBox;
  if (plate.safeBox && plate.safeBox.halfSize > 0) {
    const symbolMax = Math.max(width, height);
    const fit = symbolMax / (plate.safeBox.halfSize * 2);
    const canvasW = box.width * fit;
    const canvasH = box.height * fit;
    const tx = -box.x * fit;
    const ty = -box.y * fit;
    const ox = (plate.safeBox.cx - box.x) * fit - width / 2;
    const oy = (plate.safeBox.cy - box.y) * fit - height / 2;
    const size = pixelSize
      ? ` width="${pixelSize}" height="${f((pixelSize * canvasH) / canvasW)}"`
      : '';
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${f(canvasW)} ${f(canvasH)}"${size} ${dataAttr}>` +
      backgroundRect(0, 0, canvasW, canvasH) +
      `<path d="${plate.path}" fill="${plate.fill ?? background}" transform="translate(${f(tx)} ${f(ty)}) scale(${+fit.toFixed(6)})" data-qrafix-lattice-plate="true"/>` +
      `<g transform="translate(${f(ox)},${f(oy)})">${innerSvg}</g>` +
      '</svg>'
    );
  }

  const plateScale = Math.max(1.05, Math.min(2, plate.scale ?? 1.42));
  const canvasW = width * plateScale;
  const canvasH = height * plateScale;
  const fit = Math.min(canvasW / box.width, canvasH / box.height);
  const tx = (canvasW - box.width * fit) / 2 - box.x * fit;
  const ty = (canvasH - box.height * fit) / 2 - box.y * fit;
  const ox = (canvasW - width) / 2;
  const oy = (canvasH - height) / 2;
  const size = pixelSize
    ? ` width="${pixelSize}" height="${f((pixelSize * canvasH) / canvasW)}"`
    : '';

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${f(canvasW)} ${f(canvasH)}"${size} ${dataAttr}>` +
    backgroundRect(0, 0, canvasW, canvasH) +
    `<path d="${plate.path}" fill="${plate.fill ?? background}" transform="translate(${f(tx)} ${f(ty)}) scale(${+fit.toFixed(6)})" data-qrafix-lattice-plate="true"/>` +
    `<g transform="translate(${f(ox)},${f(oy)})">${innerSvg}</g>` +
    '</svg>'
  );
}

export function renderPolygonViewfindersSvg(options: {
  readonly vertices: readonly (readonly [number, number])[];
  readonly centroid: readonly [number, number];
  readonly finderColor?: string;
  readonly finderShape?: LatticeFinderShape;
  readonly armLength: number;
  readonly thickness: number;
  readonly inset?: number;
}): string {
  const {
    vertices,
    centroid,
    finderColor = '#000000',
    finderShape = 'sharp',
    armLength,
    thickness,
    inset = thickness * 1.4,
  } = options;
  const n = vertices.length;
  if (n < 3) return '';
  const f = (v: number) => `${+v.toFixed(3)}`;

  const norm = (dx: number, dy: number): readonly [number, number] => {
    const len = Math.hypot(dx, dy) || 1;
    return [dx / len, dy / len];
  };

  const parts: string[] = [];

  for (let i = 0; i < n; i++) {
    const v = vertices[i];
    const prev = vertices[(i - 1 + n) % n];
    const next = vertices[(i + 1) % n];
    const u1 = norm(prev[0] - v[0], prev[1] - v[1]);
    const u2 = norm(next[0] - v[0], next[1] - v[1]);
    let bis = norm(u1[0] + u2[0], u1[1] + u2[1]);
    // Ensure bisector points inward toward centroid
    if (bis[0] * (centroid[0] - v[0]) + bis[1] * (centroid[1] - v[1]) < 0) {
      bis = [-bis[0], -bis[1]];
    }

    const ox = v[0] + bis[0] * inset;
    const oy = v[1] + bis[1] * inset;
    const a1x = ox + u1[0] * armLength;
    const a1y = oy + u1[1] * armLength;
    const a2x = ox + u2[0] * armLength;
    const a2y = oy + u2[1] * armLength;

    const linecap =
      finderShape === 'rounded' ? 'round' : finderShape === 'chamfer' ? 'square' : 'butt';
    const linejoin =
      finderShape === 'rounded' ? 'round' : finderShape === 'chamfer' ? 'bevel' : 'miter';
    parts.push(
      `<path d="M${f(a1x)},${f(a1y)} L${f(ox)},${f(oy)} L${f(a2x)},${f(a2y)}" fill="none" stroke="${finderColor}" stroke-width="${f(thickness)}" stroke-linecap="${linecap}" stroke-linejoin="${linejoin}"/>`,
    );
  }

  return `<g data-cosmac-vertex-viewfinders="true">${parts.join('')}</g>`;
}

export function renderCircularViewfindersSvg(options: {
  readonly vertices: readonly (readonly [number, number])[];
  readonly centroid: readonly [number, number];
  readonly radiusX: number;
  readonly radiusY: number;
  readonly finderColor?: string;
  readonly finderShape?: LatticeFinderShape;
  readonly armLength: number;
  readonly thickness: number;
}): string {
  const {
    vertices,
    centroid,
    radiusX,
    radiusY,
    finderColor = '#000000',
    finderShape = 'sharp',
    armLength,
    thickness,
  } = options;
  const n = vertices.length;
  if (n < 3) return '';
  const f = (v: number) => `${+v.toFixed(3)}`;
  const [cx, cy] = centroid;
  const rx = Math.max(1, radiusX);
  const ry = Math.max(1, radiusY);
  const linecap =
    finderShape === 'rounded' ? 'round' : finderShape === 'chamfer' ? 'square' : 'butt';
  const parts: string[] = [];

  for (let i = 0; i < n; i++) {
    const v = vertices[i];
    const angle = Math.atan2(v[1] - cy, v[0] - cx);
    const localR = Math.hypot(rx * -Math.sin(angle), ry * Math.cos(angle)) || 1;
    const halfAngle = armLength / localR;
    const a1 = angle - halfAngle;
    const a2 = angle + halfAngle;
    parts.push(
      `<path d="M${f(cx + rx * Math.cos(a1))},${f(cy + ry * Math.sin(a1))} A${f(rx)},${f(ry)} 0 0,1 ${f(cx + rx * Math.cos(a2))},${f(cy + ry * Math.sin(a2))}" fill="none" stroke="${finderColor}" stroke-width="${f(thickness)}" stroke-linecap="${linecap}"/>`,
    );
  }

  return `<g data-cosmac-vertex-viewfinders="true" data-cosmac-curved-viewfinders="true">${parts.join('')}</g>`;
}

export function renderCornerLFindersSvg(options: {
  readonly width: number;
  readonly height: number;
  readonly quiet: number;
  readonly frame: number;
  readonly finderColor?: string;
  readonly finderShape?: LatticeFinderShape;
}): string {
  const {
    width,
    height,
    quiet,
    frame,
    finderColor = '#000000',
    finderShape = 'sharp',
  } = options;
  const f = (v: number) => `${+v.toFixed(3)}`;
  const thick = frame * CORNER_L_THICK_RATIO;
  const innerW = width - 2 * quiet;
  const innerH = height - 2 * quiet;
  const arm = Math.max(thick * 2.8, Math.min(innerW, innerH) * 0.16);

  const renderArmPath = (ox: number, oy: number, sx: 1 | -1, sy: 1 | -1): string => {
    if (finderShape === 'sharp') {
      const hx = sx > 0 ? ox : ox - arm;
      const hy = sy > 0 ? oy : oy - thick;
      const vx = sx > 0 ? ox : ox - thick;
      const vy = sy > 0 ? oy : oy - arm;
      return (
        `<rect x="${f(hx)}" y="${f(hy)}" width="${f(arm)}" height="${f(thick)}" fill="${finderColor}"/>` +
        `<rect x="${f(vx)}" y="${f(vy)}" width="${f(thick)}" height="${f(arm)}" fill="${finderColor}"/>`
      );
    }
    const p = (dx: number, dy: number) => `${f(ox + sx * dx)},${f(oy + sy * dy)}`;
    if (finderShape === 'chamfer') {
      const ch = thick * 0.65;
      const d = `M${p(ch, 0)} L${p(arm, 0)} L${p(arm, thick)} L${p(thick, thick)} L${p(thick, arm)} L${p(0, arm)} L${p(0, ch)} Z`;
      return `<path d="${d}" fill="${finderColor}"/>`;
    }
    // rounded outer elbow & inner tips
    const r = thick * 0.45;
    const d =
      `M${p(r, 0)} L${p(arm - r, 0)} Q${p(arm, 0)} ${p(arm, thick * 0.5)} Q${p(arm, thick)} ${p(arm - r, thick)} ` +
      `L${p(thick, thick)} L${p(thick, arm - r)} Q${p(thick, arm)} ${p(thick * 0.5, arm)} Q${p(0, arm)} ${p(0, arm - r)} ` +
      `L${p(0, r)} Q${p(0, 0)} ${p(r, 0)} Z`;
    return `<path d="${d}" fill="${finderColor}"/>`;
  };

  const drawCorner = (ox: number, oy: number, sx: 1 | -1, sy: 1 | -1): string =>
    renderArmPath(ox, oy, sx, sy);

  return (
    `<g data-qrafix-lattice-finders="true">` +
    drawCorner(quiet, quiet, 1, 1) +
    drawCorner(width - quiet, quiet, -1, 1) +
    drawCorner(quiet, height - quiet, 1, -1) +
    drawCorner(width - quiet, height - quiet, -1, -1) +
    `</g>`
  );
}

type CornerRole = 'tl' | 'tr' | 'bl' | 'br';

interface CornerLCandidate {
  readonly role: CornerRole;
  readonly bx0: number;
  readonly by0: number;
  readonly bx1: number;
  readonly by1: number;
  readonly arm: number;
  readonly thick: number;
  readonly outerX: number;
  readonly outerY: number;
  readonly white: RgbRef;
  readonly black: RgbRef;
  readonly pip: boolean;
}

function edgeDarkFraction(
  lumaValues: Uint8Array,
  width: number,
  height: number,
  darkThreshold: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  nx: number,
  ny: number,
  reach: number,
): number {
  const steps = Math.max(4, Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)));
  let dark = 0;
  for (let i = 0; i <= steps; i++) {
    const x = Math.round(x0 + ((x1 - x0) * i) / steps);
    const y = Math.round(y0 + ((y1 - y0) * i) / steps);
    for (let d = 0; d <= reach; d++) {
      const px = x + nx * d;
      const py = y + ny * d;
      if (px < 0 || py < 0 || px >= width || py >= height) break;
      if (lumaValues[py * width + px] < darkThreshold) {
        dark++;
        break;
      }
    }
  }
  return dark / (steps + 1);
}

function measureArmThickness(
  lumaValues: Uint8Array,
  width: number,
  darkThreshold: number,
  bx0: number,
  by0: number,
  bx1: number,
  by1: number,
  role: CornerRole,
): number {
  const bw = bx1 - bx0 + 1;
  const bh = by1 - by0 + 1;
  const sx = role === 'tl' || role === 'bl' ? 1 : -1;
  const sy = role === 'tl' || role === 'tr' ? 1 : -1;
  const sampleX = sx > 0 ? bx0 + Math.round(bw * 0.65) : bx1 - Math.round(bw * 0.65);
  const sampleY = sy > 0 ? by0 + Math.round(bh * 0.65) : by1 - Math.round(bh * 0.65);
  // The bbox edge is anti-aliased and a perspective warp shears the arm by a
  // few pixels, so skip the soft margin before counting the dark run.
  const reach = Math.max(2, Math.round(Math.min(bw, bh) * 0.2));
  const run = (x0: number, y0: number, dx: number, dy: number, limit: number): number => {
    let start = -1;
    for (let i = 0; i <= reach && i < limit; i++) {
      if (lumaValues[(y0 + dy * i) * width + x0 + dx * i] < darkThreshold) {
        start = i;
        break;
      }
    }
    if (start < 0) return 0;
    let length = 0;
    for (let i = start; i < limit; i++) {
      if (lumaValues[(y0 + dy * i) * width + x0 + dx * i] < darkThreshold) length++;
      else break;
    }
    return length;
  };
  const vRun = run(sampleX, sy > 0 ? by0 : by1, 0, sy, bh);
  const hRun = run(sx > 0 ? bx0 : bx1, sampleY, sx, 0, bw);
  const runs = [vRun, hRun].filter((value) => value >= 2);
  return runs.length > 0 ? Math.min(...runs) : 0;
}

/**
 * True bracket corner: intersection of the two outer edge lines. The bbox
 * corner is a phantom under a keystone warp (a slanted arm tip extends it),
 * and the darkest pixel on the outer row is inset by the rounded elbow.
 * Mid-span edge points avoid both roundings and stay straight under warp.
 */
function cornerIntersection(
  lumaValues: Uint8Array,
  width: number,
  darkThreshold: number,
  bx0: number,
  by0: number,
  bx1: number,
  by1: number,
  role: CornerRole,
): { x: number; y: number } {
  const bw = bx1 - bx0 + 1;
  const bh = by1 - by0 + 1;
  const sx = role === 'tl' || role === 'bl' ? 1 : -1;
  const sy = role === 'tl' || role === 'tr' ? 1 : -1;
  const fit = (points: readonly (readonly [number, number])[]): [number, number] => {
    const n = points.length;
    if (n === 0) return [0, 0];
    let sxSum = 0;
    let sySum = 0;
    let sxx = 0;
    let sxy = 0;
    for (const [px, py] of points) {
      sxSum += px;
      sySum += py;
      sxx += px * px;
      sxy += px * py;
    }
    const den = n * sxx - sxSum * sxSum;
    if (Math.abs(den) < 1e-9) return [0, sySum / n];
    const slope = (n * sxy - sxSum * sySum) / den;
    return [slope, (sySum - slope * sxSum) / n];
  };

  const hPoints: [number, number][] = [];
  for (let x = bx0 + Math.round(bw * 0.3); x <= bx0 + Math.round(bw * 0.7); x++) {
    for (let step = 0; step < bh; step++) {
      const y = sy > 0 ? by0 + step : by1 - step;
      if (lumaValues[y * width + x] < darkThreshold) {
        hPoints.push([x, y]);
        break;
      }
    }
  }
  const vPoints: [number, number][] = [];
  for (let y = by0 + Math.round(bh * 0.3); y <= by0 + Math.round(bh * 0.7); y++) {
    for (let step = 0; step < bw; step++) {
      const x = sx > 0 ? bx0 + step : bx1 - step;
      if (lumaValues[y * width + x] < darkThreshold) {
        vPoints.push([y, x]);
        break;
      }
    }
  }
  const [mh, bhIntercept] = fit(hPoints);
  const [mv, bvIntercept] = fit(vPoints);
  const den = 1 - mv * mh;
  if (Math.abs(den) < 1e-9 || hPoints.length === 0 || vPoints.length === 0) {
    return { x: sx > 0 ? bx0 : bx1, y: sy > 0 ? by0 : by1 };
  }
  const x = (mv * bhIntercept + bvIntercept) / den;
  const y = mh * x + bhIntercept;
  return { x: Math.round(x), y: Math.round(y) };
}

let locatorSeen = new Uint8Array(0);
let locatorStack = new Int32Array(0);
let coarseLumaBuf = new Uint8Array(0);
let patchLumaBuf = new Uint8Array(0);
let patchSeenBuf = new Uint8Array(0);
let patchStackBuf = new Int32Array(0);

function ensureLocatorScratch(pixelCount: number) {
  if (locatorSeen.length < pixelCount) {
    locatorSeen = new Uint8Array(pixelCount);
    locatorStack = new Int32Array(pixelCount);
  } else {
    locatorSeen.fill(0, 0, pixelCount);
  }
  return { seen: locatorSeen, stack: locatorStack };
}

function ensureCoarseLuma(pixelCount: number): Uint8Array {
  if (coarseLumaBuf.length < pixelCount) {
    coarseLumaBuf = new Uint8Array(pixelCount);
  }
  return coarseLumaBuf;
}

function ensurePatchScratch(pixelCount: number) {
  if (patchLumaBuf.length < pixelCount) {
    patchLumaBuf = new Uint8Array(pixelCount);
    patchSeenBuf = new Uint8Array(pixelCount);
    patchStackBuf = new Int32Array(pixelCount);
  } else {
    patchSeenBuf.fill(0, 0, pixelCount);
  }
  return { patchLuma: patchLumaBuf, patchSeen: patchSeenBuf, patchStack: patchStackBuf };
}

interface CoarseCornerCandidate {
  role: CornerRole;
  bx0: number;
  by0: number;
  bx1: number;
  by1: number;
  arm: number;
  outerX: number;
  outerY: number;
  seedX: number;
  seedY: number;
}

function refineCornerLBracket(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  darkThreshold: number,
  achromatic: boolean,
  cand: CoarseCornerCandidate,
  step: number,
): CornerLCandidate | null {
  const pad = Math.max(8, step * 4);
  const wx0 = Math.max(0, cand.bx0 * step - pad);
  const wy0 = Math.max(0, cand.by0 * step - pad);
  const wx1 = Math.min(width - 1, cand.bx1 * step + step - 1 + pad);
  const wy1 = Math.min(height - 1, cand.by1 * step + step - 1 + pad);
  const pw = wx1 - wx0 + 1;
  const ph = wy1 - wy0 + 1;
  const pCount = pw * ph;
  const { patchLuma, patchSeen, patchStack } = ensurePatchScratch(pCount);

  for (let py = 0; py < ph; py++) {
    const srcRow = (wy0 + py) * width + wx0;
    const dstRow = py * pw;
    for (let px = 0; px < pw; px++) {
      const idx = (srcRow + px) * 4;
      patchLuma[dstRow + px] = luma(rgba[idx], rgba[idx + 1], rgba[idx + 2]);
    }
  }

  const sx0 = cand.seedX - wx0;
  const sy0 = cand.seedY - wy0;
  if (sx0 < 0 || sy0 < 0 || sx0 >= pw || sy0 >= ph) return null;
  const seedIdx = sy0 * pw + sx0;
  if (patchLuma[seedIdx] >= darkThreshold) return null;

  patchSeen[seedIdx] = 1;
  let sp = 0;
  patchStack[sp++] = seedIdx;
  let bx0 = pw;
  let by0 = ph;
  let bx1 = -1;
  let by1 = -1;
  let count = 0;
  while (sp > 0) {
    const index = patchStack[--sp];
    const y = (index / pw) | 0;
    const x = index - y * pw;
    count++;
    if (x < bx0) bx0 = x;
    if (x > bx1) bx1 = x;
    if (y < by0) by0 = y;
    if (y > by1) by1 = y;
    if (x > 0 && !patchSeen[index - 1] && patchLuma[index - 1] < darkThreshold) {
      patchSeen[index - 1] = 1;
      patchStack[sp++] = index - 1;
    }
    if (x < pw - 1 && !patchSeen[index + 1] && patchLuma[index + 1] < darkThreshold) {
      patchSeen[index + 1] = 1;
      patchStack[sp++] = index + 1;
    }
    if (y > 0 && !patchSeen[index - pw] && patchLuma[index - pw] < darkThreshold) {
      patchSeen[index - pw] = 1;
      patchStack[sp++] = index - pw;
    }
    if (y < ph - 1 && !patchSeen[index + pw] && patchLuma[index + pw] < darkThreshold) {
      patchSeen[index + pw] = 1;
      patchStack[sp++] = index + pw;
    }
  }

  const bw = bx1 - bx0 + 1;
  const bh = by1 - by0 + 1;
  const maxBox = Math.floor(Math.min(width, height) * 0.45);
  if (bw < 8 || bh < 8 || bw > maxBox || bh > maxBox) return null;
  const aspect = bw / bh;
  if (aspect < 0.65 || aspect > 1.55) return null;
  const fill = count / (bw * bh);
  if (fill < 0.03 || fill > 0.68) return null;

  const reach = Math.max(2, Math.min(16, Math.round(Math.min(bw, bh) * 0.18)));
  const topDark = edgeDarkFraction(patchLuma, pw, ph, darkThreshold, bx0 + 1, by0 + 1, bx1 - 1, by0 + 1, 0, 1, reach);
  const botDark = edgeDarkFraction(patchLuma, pw, ph, darkThreshold, bx0 + 1, by1 - 1, bx1 - 1, by1 - 1, 0, -1, reach);
  const leftDark = edgeDarkFraction(patchLuma, pw, ph, darkThreshold, bx0 + 1, by0 + 1, bx0 + 1, by1 - 1, 1, 0, reach);
  const rightDark = edgeDarkFraction(patchLuma, pw, ph, darkThreshold, bx1 - 1, by0 + 1, bx1 - 1, by1 - 1, -1, 0, reach);

  let role: CornerRole | null = null;
  if (topDark >= 0.75 && leftDark >= 0.75 && botDark < 0.96 && rightDark < 0.96) role = 'tl';
  else if (topDark >= 0.75 && rightDark >= 0.75 && botDark < 0.96 && leftDark < 0.96) role = 'tr';
  else if (botDark >= 0.75 && leftDark >= 0.75 && topDark < 0.96 && rightDark < 0.96) role = 'bl';
  else if (botDark >= 0.75 && rightDark >= 0.75 && topDark < 0.96 && leftDark < 0.96) role = 'br';
  if (role !== cand.role) return null;

  const thick = measureArmThickness(patchLuma, pw, darkThreshold, bx0, by0, bx1, by1, role);
  if (thick < 2 || thick > Math.min(bw, bh) * 0.45) return null;

  const sx = role === 'tl' || role === 'bl' ? 1 : -1;
  const sy = role === 'tl' || role === 'tr' ? 1 : -1;
  const corner = cornerIntersection(patchLuma, pw, darkThreshold, bx0, by0, bx1, by1, role);
  const outerX = wx0 + corner.x;
  const outerY = wy0 + corner.y;

  const probe = (fx: number, fy: number, radius: number) =>
    sampleRef(rgba, width, height, outerX + sx * thick * fx, outerY + sy * thick * fy, radius);
  let gapSample: RgbRef | null = null;
  let gapLumaBest = -1;
  for (const fx of [0.95, 1.15, 1.3, 1.45, 1.6]) {
    for (const fy of [0.95, 1.15, 1.3, 1.45, 1.6]) {
      const candidate = probe(fx, fy, Math.max(1, thick * 0.15));
      const value = luma(candidate.r, candidate.g, candidate.b);
      if (value > gapLumaBest) {
        gapLumaBest = value;
        gapSample = candidate;
      }
    }
  }
  if (!gapSample || gapLumaBest <= darkThreshold) return null;

  const pipScore = (sample: RgbRef, gapLuma: number) =>
    achromatic
      ? Math.abs(luma(sample.r, sample.g, sample.b) - gapLuma)
      : Math.max(sample.r, sample.g, sample.b) - Math.min(sample.r, sample.g, sample.b);
  let bestPipScore = -1;
  for (const fx of [1.6, 1.85, 2.05, 2.3, 2.55]) {
    for (const fy of [1.6, 1.85, 2.05, 2.3, 2.55]) {
      const candidate = probe(fx, fy, Math.max(1, thick * 0.25));
      const score = pipScore(candidate, gapLumaBest);
      if (score > bestPipScore) bestPipScore = score;
    }
  }
  const pipPresent = achromatic ? bestPipScore >= 20 : bestPipScore >= 45;
  const blackSample = sampleRef(
    rgba,
    width,
    height,
    outerX + sx * (thick * 0.5),
    outerY + sy * (thick * 0.5),
    Math.max(1, thick * 0.25),
  );
  return {
    role,
    bx0: wx0 + bx0,
    by0: wy0 + by0,
    bx1: wx0 + bx1,
    by1: wy0 + by1,
    arm: (bw + bh) / 2,
    thick,
    outerX,
    outerY,
    white: gapSample,
    black: blackSample,
    pip: pipPresent,
  };
}

function selectBestCornerQuartet(
  byRole: Record<CornerRole, CornerLCandidate[]>,
): { tl: CornerLCandidate; tr: CornerLCandidate; bl: CornerLCandidate; br: CornerLCandidate } | null {
  let bestQuartet: { tl: CornerLCandidate; tr: CornerLCandidate; bl: CornerLCandidate; br: CornerLCandidate; score: number } | null = null;
  for (const tl of byRole.tl) {
    for (const tr of byRole.tr) {
      if (tr.outerX - tl.outerX < 32) continue;
      if (Math.abs(tr.outerY - tl.outerY) > (tr.outerX - tl.outerX) * 0.25) continue;
      for (const bl of byRole.bl) {
        if (bl.outerY - tl.outerY < 32) continue;
        if (Math.abs(bl.outerX - tl.outerX) > (bl.outerY - tl.outerY) * 0.25) continue;
        for (const br of byRole.br) {
          if (br.outerX - bl.outerX < 32 || br.outerY - tr.outerY < 32) continue;
          const arms = [tl.arm, tr.arm, bl.arm, br.arm];
          const minArm = Math.min(...arms);
          const maxArm = Math.max(...arms);
          if (maxArm > minArm * 1.45) continue;

          const topW = tr.outerX - tl.outerX;
          const botW = br.outerX - bl.outerX;
          const leftH = bl.outerY - tl.outerY;
          const rightH = br.outerY - tr.outerY;
          const skew =
            Math.abs(topW - botW) / Math.max(topW, botW) +
            Math.abs(leftH - rightH) / Math.max(leftH, rightH);
          if (skew > 0.35) continue;

          const score = topW + leftH - skew * 100 - (maxArm - minArm) * 5;
          if (!bestQuartet || score > bestQuartet.score) {
            bestQuartet = { tl, tr, bl, br, score };
          }
        }
      }
    }
  }
  return bestQuartet;
}

function buildCornerLFrame(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  lumaValues: Uint8Array,
  darkThreshold: number,
  bestQuartet: { tl: CornerLCandidate; tr: CornerLCandidate; bl: CornerLCandidate; br: CornerLCandidate },
): LocatedFrame | null {
  const { tl, tr, bl, br } = bestQuartet;
  const minX = Math.round((tl.outerX + bl.outerX) / 2);
  const maxX = Math.round((tr.outerX + br.outerX) / 2);
  const minY = Math.round((tl.outerY + tr.outerY) / 2);
  const maxY = Math.round((bl.outerY + br.outerY) / 2);
  const armThick = median([tl.thick, tr.thick, bl.thick, br.thick]);
  const frameThickness = Math.max(2, Math.round(armThick / CORNER_L_THICK_RATIO));
  const innerX = minX + frameThickness;
  const innerY = minY + frameThickness;
  const innerW = maxX - minX + 1 - 2 * frameThickness;
  const innerH = maxY - minY + 1 - 2 * frameThickness;
  if (innerW < 32 || innerH < 32) return null;

  const white: RgbRef = {
    r: (tl.white.r + tr.white.r + bl.white.r + br.white.r) / 4,
    g: (tl.white.g + tr.white.g + bl.white.g + br.white.g) / 4,
    b: (tl.white.b + tr.white.b + bl.white.b + br.white.b) / 4,
  };
  const armBlack: RgbRef = {
    r: (tl.black.r + tr.black.r + bl.black.r + br.black.r) / 4,
    g: (tl.black.g + tr.black.g + bl.black.g + br.black.g) / 4,
    b: (tl.black.b + tr.black.b + bl.black.b + br.black.b) / 4,
  };
  const black = resolveBlackInk(
    rgba,
    width,
    height,
    armBlack,
    innerX,
    innerY,
    innerX + innerW - 1,
    innerY + innerH - 1,
  );

  return {
    luma: lumaValues,
    darkThreshold,
    minX,
    minY,
    maxX,
    maxY,
    frameThickness,
    innerX,
    innerY,
    innerW,
    innerH,
    white,
    black,
    finderKind: 'corner-l',
    finderPip: [tl, tr, bl, br].filter((corner) => corner.pip).length >= 3,
    corners: {
      tl: { x: tl.outerX, y: tl.outerY },
      tr: { x: tr.outerX, y: tr.outerY },
      bl: { x: bl.outerX, y: bl.outerY },
      br: { x: br.outerX, y: br.outerY },
    },
  };
}

const EMPTY_LUMA = new Uint8Array(0);

function locateCornerLFrameCoarse(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  step: number,
): { ok: true; frame: LocatedFrame } | { ok: false; reason: string } {
  const cw = Math.floor(width / step);
  const ch = Math.floor(height / step);
  const cCount = cw * ch;
  const cLuma = ensureCoarseLuma(cCount);
  let minLuma = 255;
  let maxLuma = 0;
  let maxChroma = 0;
  for (let cy = 0; cy < ch; cy++) {
    const srcRow = cy * step * width;
    const dstRow = cy * cw;
    for (let cx = 0; cx < cw; cx++) {
      const idx = (srcRow + cx * step) * 4;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];
      const l = fastLuma(r, g, b);
      cLuma[dstRow + cx] = l;
      if (l < minLuma) minLuma = l;
      if (l > maxLuma) maxLuma = l;
      const hi = r > g ? (r > b ? r : b) : g > b ? g : b;
      const lo = r < g ? (r < b ? r : b) : g < b ? g : b;
      const chroma = hi - lo;
      if (chroma > maxChroma) maxChroma = chroma;
    }
  }
  if (maxLuma - minLuma < 40) return { ok: false, reason: 'no contrast' };
  const darkThreshold = (minLuma + maxLuma) / 2;
  const achromatic = maxChroma <= ACHROMATIC_CHROMA;

  let borderSum = 0;
  let borderCount = 0;
  for (let cx = 0; cx < cw; cx++) {
    borderSum += cLuma[cx] + cLuma[(ch - 1) * cw + cx];
    borderCount += 2;
  }
  for (let cy = 1; cy < ch - 1; cy++) {
    borderSum += cLuma[cy * cw] + cLuma[cy * cw + cw - 1];
    borderCount += 2;
  }
  const darkBg = borderCount > 0 && borderSum / borderCount < 100;

  let activeMap: Uint8Array = cLuma;
  let activeThreshold = darkThreshold;
  if (darkBg) {
    let br = 0;
    let bg = 0;
    let bb = 0;
    let bCnt = 0;
    for (let cx = 0; cx < cw; cx++) {
      const top = cx * step * 4;
      const bot = ((ch - 1) * step * width + cx * step) * 4;
      br += rgba[top] + rgba[bot];
      bg += rgba[top + 1] + rgba[bot + 1];
      bb += rgba[top + 2] + rgba[bot + 2];
      bCnt += 2;
    }
    const meanR = br / bCnt;
    const meanG = bg / bCnt;
    const meanB = bb / bCnt;
    const cInk = new Uint8Array(cCount);
    let inkCount = 0;
    for (let cy = 0; cy < ch; cy++) {
      const srcRow = cy * step * width;
      const dstRow = cy * cw;
      for (let cx = 0; cx < cw; cx++) {
        const idx = (srcRow + cx * step) * 4;
        const dr = rgba[idx] - meanR;
        const dg = rgba[idx + 1] - meanG;
        const db = rgba[idx + 2] - meanB;
        const far = dr * dr + dg * dg + db * db > 45 * 45;
        cInk[dstRow + cx] = far ? 0 : 255;
        if (far) inkCount++;
      }
    }
    if (inkCount >= cCount * 0.02) {
      activeMap = cInk;
      activeThreshold = 128;
    }
  }

  const { seen, stack } = ensureLocatorScratch(cCount);
  const minDimCoarse = Math.min(cw, ch);
  const maxBox = Math.floor(minDimCoarse * 0.45);
  const minBox = Math.max(4, Math.floor(minDimCoarse * 0.05));
  const byRole: Record<CornerRole, CoarseCornerCandidate[]> = { tl: [], tr: [], bl: [], br: [] };

  for (let start = 0; start < cCount; start++) {
    if (seen[start] || activeMap[start] >= activeThreshold) continue;
    seen[start] = 1;
    let sp = 0;
    stack[sp++] = start;
    const sy0 = (start / cw) | 0;
    const sx0 = start - sy0 * cw;
    let bx0 = cw;
    let by0 = ch;
    let bx1 = -1;
    let by1 = -1;
    let count = 0;

    while (sp > 0) {
      const index = stack[--sp];
      const y = (index / cw) | 0;
      const x = index - y * cw;
      count++;
      if (x < bx0) bx0 = x;
      if (x > bx1) bx1 = x;
      if (y < by0) by0 = y;
      if (y > by1) by1 = y;
      if (x > 0 && !seen[index - 1] && activeMap[index - 1] < activeThreshold) {
        seen[index - 1] = 1;
        stack[sp++] = index - 1;
      }
      if (x < cw - 1 && !seen[index + 1] && activeMap[index + 1] < activeThreshold) {
        seen[index + 1] = 1;
        stack[sp++] = index + 1;
      }
      if (y > 0 && !seen[index - cw] && activeMap[index - cw] < activeThreshold) {
        seen[index - cw] = 1;
        stack[sp++] = index - cw;
      }
      if (y < ch - 1 && !seen[index + cw] && activeMap[index + cw] < activeThreshold) {
        seen[index + cw] = 1;
        stack[sp++] = index + cw;
      }
    }

    const bw = bx1 - bx0 + 1;
    const bh = by1 - by0 + 1;
    if (bw < minBox || bh < minBox || bw > maxBox || bh > maxBox) continue;
    const aspect = bw / bh;
    if (aspect < 0.65 || aspect > 1.55) continue;
    const fill = count / (bw * bh);
    if (fill < 0.03 || fill > 0.72) continue;

    const reach = Math.max(1, Math.min(Math.max(2, Math.round(16 / step)), Math.round(Math.min(bw, bh) * 0.18)));
    const topDark = edgeDarkFraction(activeMap, cw, ch, activeThreshold, bx0, by0, bx1, by0, 0, 1, reach);
    const botDark = edgeDarkFraction(activeMap, cw, ch, activeThreshold, bx0, by1, bx1, by1, 0, -1, reach);
    const leftDark = edgeDarkFraction(activeMap, cw, ch, activeThreshold, bx0, by0, bx0, by1, 1, 0, reach);
    const rightDark = edgeDarkFraction(activeMap, cw, ch, activeThreshold, bx1, by0, bx1, by1, -1, 0, reach);

    let role: CornerRole | null = null;
    if (topDark >= 0.7 && leftDark >= 0.7 && botDark < 0.96 && rightDark < 0.96) role = 'tl';
    else if (topDark >= 0.7 && rightDark >= 0.7 && botDark < 0.96 && leftDark < 0.96) role = 'tr';
    else if (botDark >= 0.7 && leftDark >= 0.7 && topDark < 0.96 && rightDark < 0.96) role = 'bl';
    else if (botDark >= 0.7 && rightDark >= 0.7 && topDark < 0.96 && leftDark < 0.96) role = 'br';
    if (!role) continue;

    byRole[role].push({
      role,
      bx0,
      by0,
      bx1,
      by1,
      arm: ((bw + bh) / 2) * step,
      outerX: (role === 'tl' || role === 'bl' ? bx0 : bx1) * step,
      outerY: (role === 'tl' || role === 'tr' ? by0 : by1) * step,
      seedX: sx0 * step,
      seedY: sy0 * step,
    });
  }

  if (!byRole.tl.length || !byRole.tr.length || !byRole.bl.length || !byRole.br.length) {
    return { ok: false, reason: 'no coarse corner quartet' };
  }

  const refined: Record<CornerRole, CornerLCandidate[]> = { tl: [], tr: [], bl: [], br: [] };
  for (const role of ['tl', 'tr', 'bl', 'br'] as const) {
    byRole[role].sort((a, b) => b.arm - a.arm);
    const limit = Math.min(byRole[role].length, 8);
    for (let i = 0; i < limit; i++) {
      const r = refineCornerLBracket(rgba, width, height, darkThreshold, achromatic, byRole[role][i], step);
      if (r) refined[role].push(r);
    }
  }
  const bestQuartet = selectBestCornerQuartet(refined);
  if (!bestQuartet) return { ok: false, reason: 'no refined corner quartet' };
  const built = buildCornerLFrame(rgba, width, height, EMPTY_LUMA, darkThreshold, bestQuartet);
  return built ? { ok: true, frame: built } : { ok: false, reason: 'inner area too small' };
}

function locateCornerLFrame(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  lumaValues: Uint8Array,
  darkThreshold: number,
  achromatic = false,
): LocatedFrame | null {
  const pixelCount = width * height;
  const minDim = Math.min(width, height);
  const maxBox = Math.floor(minDim * 0.45);
  const { seen, stack } = ensureLocatorScratch(pixelCount);
  const byRole: Record<CornerRole, CornerLCandidate[]> = { tl: [], tr: [], bl: [], br: [] };

  for (let start = 0; start < pixelCount; start++) {
    if (seen[start] || lumaValues[start] >= darkThreshold) continue;
    seen[start] = 1;
    let sp = 0;
    stack[sp++] = start;
    let bx0 = width;
    let by0 = height;
    let bx1 = -1;
    let by1 = -1;
    let count = 0;

    while (sp > 0) {
      const index = stack[--sp];
      const y = (index / width) | 0;
      const x = index - y * width;
      count++;
      if (x < bx0) bx0 = x;
      if (x > bx1) bx1 = x;
      if (y < by0) by0 = y;
      if (y > by1) by1 = y;
      if (x > 0 && !seen[index - 1] && lumaValues[index - 1] < darkThreshold) {
        seen[index - 1] = 1;
        stack[sp++] = index - 1;
      }
      if (x < width - 1 && !seen[index + 1] && lumaValues[index + 1] < darkThreshold) {
        seen[index + 1] = 1;
        stack[sp++] = index + 1;
      }
      if (y > 0 && !seen[index - width] && lumaValues[index - width] < darkThreshold) {
        seen[index - width] = 1;
        stack[sp++] = index - width;
      }
      if (y < height - 1 && !seen[index + width] && lumaValues[index + width] < darkThreshold) {
        seen[index + width] = 1;
        stack[sp++] = index + width;
      }
    }

    const bw = bx1 - bx0 + 1;
    const bh = by1 - by0 + 1;
    if (bw < 8 || bh < 8 || bw > maxBox || bh > maxBox) continue;
    const aspect = bw / bh;
    if (aspect < 0.65 || aspect > 1.55) continue;
    const fill = count / (bw * bh);
    if (fill < 0.03 || fill > 0.68) continue;

    const reach = Math.max(2, Math.min(16, Math.round(Math.min(bw, bh) * 0.18)));
    const topDark = edgeDarkFraction(lumaValues, width, height, darkThreshold, bx0 + 1, by0 + 1, bx1 - 1, by0 + 1, 0, 1, reach);
    const botDark = edgeDarkFraction(lumaValues, width, height, darkThreshold, bx0 + 1, by1 - 1, bx1 - 1, by1 - 1, 0, -1, reach);
    const leftDark = edgeDarkFraction(lumaValues, width, height, darkThreshold, bx0 + 1, by0 + 1, bx0 + 1, by1 - 1, 1, 0, reach);
    const rightDark = edgeDarkFraction(lumaValues, width, height, darkThreshold, bx1 - 1, by0 + 1, bx1 - 1, by1 - 1, -1, 0, reach);

    let role: CornerRole | null = null;
    if (topDark >= 0.75 && leftDark >= 0.75 && botDark < 0.96 && rightDark < 0.96) role = 'tl';
    else if (topDark >= 0.75 && rightDark >= 0.75 && botDark < 0.96 && leftDark < 0.96) role = 'tr';
    else if (botDark >= 0.75 && leftDark >= 0.75 && topDark < 0.96 && rightDark < 0.96) role = 'bl';
    else if (botDark >= 0.75 && rightDark >= 0.75 && topDark < 0.96 && leftDark < 0.96) role = 'br';
    if (!role) continue;

    const thick = measureArmThickness(lumaValues, width, darkThreshold, bx0, by0, bx1, by1, role);
    if (thick < 2 || thick > Math.min(bw, bh) * 0.45) continue;

    const sx = role === 'tl' || role === 'bl' ? 1 : -1;
    const sy = role === 'tl' || role === 'tr' ? 1 : -1;
    const corner = cornerIntersection(lumaValues, width, darkThreshold, bx0, by0, bx1, by1, role);
    const outerX = corner.x;
    const outerY = corner.y;

    const probe = (fx: number, fy: number, radius: number) =>
      sampleRef(rgba, width, height, outerX + sx * thick * fx, outerY + sy * thick * fy, radius);
    let gapSample: RgbRef | null = null;
    let gapLumaBest = -1;
    for (const fx of [0.95, 1.15, 1.3, 1.45, 1.6]) {
      for (const fy of [0.95, 1.15, 1.3, 1.45, 1.6]) {
        const candidate = probe(fx, fy, Math.max(1, thick * 0.15));
        const value = luma(candidate.r, candidate.g, candidate.b);
        if (value > gapLumaBest) {
          gapLumaBest = value;
          gapSample = candidate;
        }
      }
    }
    if (!gapSample || gapLumaBest <= darkThreshold) continue;

    const pipScore = (sample: RgbRef, gapLuma: number) =>
      achromatic
        ? Math.abs(luma(sample.r, sample.g, sample.b) - gapLuma)
        : Math.max(sample.r, sample.g, sample.b) - Math.min(sample.r, sample.g, sample.b);
    const gapLuma = gapLumaBest;
    let bestPipScore = -1;
    for (const fx of [1.6, 1.85, 2.05, 2.3, 2.55]) {
      for (const fy of [1.6, 1.85, 2.05, 2.3, 2.55]) {
        const candidate = probe(fx, fy, Math.max(1, thick * 0.25));
        const score = pipScore(candidate, gapLuma);
        if (score > bestPipScore) bestPipScore = score;
      }
    }
    const pipPresent = achromatic ? bestPipScore >= 20 : bestPipScore >= 45;

    const blackSample = sampleRef(
      rgba,
      width,
      height,
      outerX + sx * (thick * 0.5),
      outerY + sy * (thick * 0.5),
      Math.max(1, thick * 0.25),
    );

    byRole[role].push({
      role,
      bx0,
      by0,
      bx1,
      by1,
      arm: (bw + bh) / 2,
      thick,
      outerX,
      outerY,
      white: gapSample,
      black: blackSample,
      pip: pipPresent,
    });
  }

  if (!byRole.tl.length || !byRole.tr.length || !byRole.bl.length || !byRole.br.length) return null;
  const bestQuartet = selectBestCornerQuartet(byRole);
  if (!bestQuartet) return null;
  return buildCornerLFrame(rgba, width, height, lumaValues, darkThreshold, bestQuartet);
}

function locateSolidFrame(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  lumaValues: Uint8Array,
  darkThreshold: number,
): { ok: true; frame: LocatedFrame } | { ok: false; reason: string } {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (lumaValues[y * width + x] < darkThreshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX <= minX || maxY <= minY) return { ok: false, reason: 'no frame' };

  const midY = Math.round((minY + maxY) / 2);
  const midX = Math.round((minX + maxX) / 2);
  let leftRun = 0;
  for (let x = minX; x <= maxX && lumaValues[midY * width + x] < darkThreshold; x++) leftRun++;
  let rightRun = 0;
  for (let x = maxX; x >= minX && lumaValues[midY * width + x] < darkThreshold; x--) rightRun++;
  let topRun = 0;
  for (let y = minY; y <= maxY && lumaValues[y * width + midX] < darkThreshold; y++) topRun++;
  const frameThickness = Math.round(median([leftRun, rightRun, topRun]));
  if (frameThickness < 2) return { ok: false, reason: 'frame too thin' };

  // Require continuous dark edges so non-framed two-tone images do not match.
  const inset = Math.max(0, Math.floor(frameThickness * 0.5));
  const reach = Math.max(2, Math.min(16, Math.round(frameThickness * 0.5)));
  const topEdge = edgeDarkFraction(lumaValues, width, height, darkThreshold, minX + inset, minY + inset, maxX - inset, minY + inset, 0, 1, reach);
  const botEdge = edgeDarkFraction(lumaValues, width, height, darkThreshold, minX + inset, maxY - inset, maxX - inset, maxY - inset, 0, -1, reach);
  const leftEdge = edgeDarkFraction(lumaValues, width, height, darkThreshold, minX + inset, minY + inset, minX + inset, maxY - inset, 1, 0, reach);
  const rightEdge = edgeDarkFraction(lumaValues, width, height, darkThreshold, maxX - inset, minY + inset, maxX - inset, maxY - inset, -1, 0, reach);
  if (topEdge < 0.85 || botEdge < 0.85 || leftEdge < 0.85 || rightEdge < 0.85) {
    return { ok: false, reason: 'no continuous frame' };
  }

  const innerX = minX + frameThickness;
  const innerY = minY + frameThickness;
  const innerW = maxX - minX + 1 - 2 * frameThickness;
  const innerH = maxY - minY + 1 - 2 * frameThickness;
  if (innerW < 32 || innerH < 32) return { ok: false, reason: 'inner area too small' };

  const white = sampleRef(rgba, width, height, innerX + innerW / 2, innerY + 4, 3);
  const frameInk = sampleRef(rgba, width, height, minX + frameThickness / 2, midY, 2);
  const black = resolveBlackInk(
    rgba,
    width,
    height,
    frameInk,
    innerX,
    innerY,
    innerX + innerW - 1,
    innerY + innerH - 1,
  );

  return {
    ok: true,
    frame: {
      luma: lumaValues,
      darkThreshold,
      minX,
      minY,
      maxX,
      maxY,
      frameThickness,
      innerX,
      innerY,
      innerW,
      innerH,
      white,
      black,
      finderKind: 'solid',
      finderPip: false,
    },
  };
}

interface FrameLumaStats {
  readonly data: Uint8Array;
  readonly min: number;
  readonly max: number;
  readonly maxChroma: number;
}

export interface FrameCache {
  readonly rgba: Uint8ClampedArray;
  fastPass: boolean;
  luma?: FrameLumaStats;
  contrast?: Uint8Array | null;
  coarseFrame?: { ok: true; frame: LocatedFrame } | { ok: false; reason: string };
  frame?: { ok: true; frame: LocatedFrame } | { ok: false; reason: string };
  coarseContour?: { ok: true; contour: ShapedContour } | { ok: false; reason: string };
  contour?: { ok: true; contour: ShapedContour } | { ok: false; reason: string };
  strip?: { ok: true; strip: FramelessBarStrip } | { ok: false; reason: string };
  stripInset?: number;
  readonly grids: Map<string, unknown>;
  readonly headers: Map<string, Float32Array>;
  readonly samples: Map<string, Float32Array>;
  readonly dualHeaders: Map<string, { readonly ring: Float32Array; readonly centerLuma: Float32Array }>;
  readonly duals: Map<string, { readonly ring: Float32Array; readonly centerLuma: Float32Array }>;
  readonly scales: Map<string, number | null>;
}

let activeFrameCache: FrameCache | null = null;

/**
 * Caches full-frame locator results across triangle/hex/square decoders and
 * fallback palettes for one image buffer so pixel passes run at most once.
 */
export function withFrameCache<T>(
  rgba: Uint8ClampedArray,
  fn: () => T,
  fastPass = false,
): T {
  const prev = activeFrameCache;
  if (prev && prev.rgba === rgba) {
    const prevFast = prev.fastPass;
    prev.fastPass = fastPass;
    try {
      return fn();
    } finally {
      prev.fastPass = prevFast;
    }
  }
  activeFrameCache = {
    rgba,
    fastPass,
    grids: new Map(),
    headers: new Map(),
    samples: new Map(),
    dualHeaders: new Map(),
    duals: new Map(),
    scales: new Map(),
  };
  try {
    return fn();
  } finally {
    activeFrameCache = prev;
  }
}

export function getFrameCache(rgba: Uint8ClampedArray): FrameCache | null {
  return activeFrameCache?.rgba === rgba ? activeFrameCache : null;
}

export function isFastScanActive(): boolean {
  return activeFrameCache?.fastPass === true;
}

function getOrComputeFullLuma(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): FrameLumaStats {
  const cache = activeFrameCache?.rgba === rgba ? activeFrameCache : null;
  if (cache?.luma) return cache.luma;
  const pixelCount = width * height;
  const data = new Uint8Array(pixelCount);
  let min = 255;
  let max = 0;
  let maxChroma = 0;
  for (let i = 0, p = 0; i < pixelCount; i++, p += 4) {
    const r = rgba[p];
    const g = rgba[p + 1];
    const b = rgba[p + 2];
    const l = luma(r, g, b);
    data[i] = l;
    if (l < min) min = l;
    if (l > max) max = l;
    const hi = r > g ? (r > b ? r : b) : g > b ? g : b;
    const lo = r < g ? (r < b ? r : b) : g < b ? g : b;
    const chroma = hi - lo;
    if (chroma > maxChroma) maxChroma = chroma;
  }
  const stats: FrameLumaStats = { data, min, max, maxChroma };
  if (cache) cache.luma = stats;
  return stats;
}

function getOrComputeContrastInk(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): Uint8Array | null {
  const cache = activeFrameCache?.rgba === rgba ? activeFrameCache : null;
  if (cache && cache.contrast !== undefined) return cache.contrast;
  const ink = contrastInk(rgba, width, height);
  if (cache) cache.contrast = ink;
  return ink;
}

function coarseStepForLocator(width: number, height: number): number {
  const minDim = Math.min(width, height);
  if (minDim >= 800) return 4;
  if (minDim >= 400) return 2;
  return 1;
}

export function locateFrame(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): { ok: true; frame: LocatedFrame } | { ok: false; reason: string } {
  const cache = activeFrameCache?.rgba === rgba ? activeFrameCache : null;
  if (cache) {
    if (cache.frame) return cache.frame;
    if (cache.fastPass) {
      if (!cache.coarseFrame) {
        if (rgba.length < width * height * 4) {
          cache.coarseFrame = { ok: false, reason: 'buffer too small' };
        } else {
          const step = coarseStepForLocator(width, height);
          if (step > 1) {
            cache.coarseFrame = locateCornerLFrameCoarse(rgba, width, height, step);
          } else {
            const { data, min, max, maxChroma } = getOrComputeFullLuma(rgba, width, height);
            if (max - min < 40) {
              cache.coarseFrame = { ok: false, reason: 'no contrast' };
            } else {
              const corner = locateCornerLFrame(rgba, width, height, data, (min + max) / 2, maxChroma <= ACHROMATIC_CHROMA);
              cache.coarseFrame = corner ? { ok: true, frame: corner } : { ok: false, reason: 'no coarse corner quartet' };
            }
          }
        }
      }
      if (cache.coarseFrame.ok) cache.frame = cache.coarseFrame;
      return cache.coarseFrame;
    }
    return (cache.frame ??= locateFrameUncached(rgba, width, height, cache.coarseFrame));
  }
  return locateFrameUncached(rgba, width, height);
}

/** Ink cut used only to retry finder detection when the midpoint pass fails. */
const DIM_FRAME_INK_RATIO = 0.3;

/**
 * Background swatch for the contrast fallback: the most common colour in a
 * frame of border samples. Generated symbols sit on one plate colour, so the
 * mode is that plate even when the finder and timing bars are printed in a
 * bright palette colour.
 */
function borderBackground(rgba: Uint8ClampedArray, width: number, height: number): RgbRef {
  const band = Math.max(2, Math.round(Math.min(width, height) * 0.06));
  const counts = new Map<number, { count: number; r: number; g: number; b: number }>();
  const add = (x: number, y: number) => {
    const idx = (y * width + x) * 4;
    const r = rgba[idx];
    const g = rgba[idx + 1];
    const b = rgba[idx + 2];
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const entry = counts.get(key);
    if (entry) {
      entry.count++;
      entry.r += r;
      entry.g += g;
      entry.b += b;
    } else {
      counts.set(key, { count: 1, r, g, b });
    }
  };
  for (let y = 0; y < band; y++) for (let x = 0; x < width; x++) add(x, y);
  for (let y = height - band; y < height; y++) for (let x = 0; x < width; x++) add(x, y);
  for (let y = band; y < height - band; y++) {
    for (let x = 0; x < band; x++) add(x, y);
    for (let x = width - band; x < width; x++) add(x, y);
  }
  let best: { count: number; r: number; g: number; b: number } | null = null;
  for (const entry of counts.values()) if (!best || entry.count > best.count) best = entry;
  if (!best) return { r: 255, g: 255, b: 255 };
  return { r: best.r / best.count, g: best.g / best.count, b: best.b / best.count };
}

/**
 * Ink map for symbols whose finder ink is not darker than the midpoint (a
 * yellow or cyan frame on white). 0 marks ink, 255 marks the plate, so the
 * luma-based locators can run unchanged.
 */
function contrastInk(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array | null {
  const background = borderBackground(rgba, width, height);
  const ink = new Uint8Array(width * height);
  let inkCount = 0;
  for (let i = 0, pixel = 0; pixel < width * height; pixel++, i += 4) {
    const dr = rgba[i] - background.r;
    const dg = rgba[i + 1] - background.g;
    const db = rgba[i + 2] - background.b;
    const far = dr * dr + dg * dg + db * db > 45 * 45;
    ink[pixel] = far ? 0 : 255;
    if (far) inkCount++;
  }
  if (inkCount < width * height * 0.02) return null;
  return ink;
}

function locateFrameUncached(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  priorCoarse?: { ok: true; frame: LocatedFrame } | { ok: false; reason: string },
): { ok: true; frame: LocatedFrame } | { ok: false; reason: string } {
  if (rgba.length < width * height * 4) return { ok: false, reason: 'buffer too small' };

  if (priorCoarse?.ok) return priorCoarse;
  const step = coarseStepForLocator(width, height);
  if (!priorCoarse && step > 1) {
    const coarse = locateCornerLFrameCoarse(rgba, width, height, step);
    if (coarse.ok) {
      const gapChroma =
        Math.max(coarse.frame.white.r, coarse.frame.white.g, coarse.frame.white.b) -
        Math.min(coarse.frame.white.r, coarse.frame.white.g, coarse.frame.white.b);
      if (gapChroma <= 30) return coarse;
    }
  }

  const { data: lumaValues, min: minLuma, max: maxLuma, maxChroma } = getOrComputeFullLuma(rgba, width, height);
  if (maxLuma - minLuma < 40) return { ok: false, reason: 'no contrast' };
  const darkThreshold = (minLuma + maxLuma) / 2;
  const achromatic = maxChroma <= ACHROMATIC_CHROMA;

  const bg = borderBackground(rgba, width, height);
  if (luma(bg.r, bg.g, bg.b) < 100) {
    const ink = getOrComputeContrastInk(rgba, width, height);
    if (ink) {
      const contrastCorner = locateCornerLFrame(rgba, width, height, ink, 128, achromatic);
      if (contrastCorner) return { ok: true, frame: contrastCorner };
      const contrastSolid = locateSolidFrame(rgba, width, height, ink, 128);
      if (contrastSolid.ok) return { ok: true, frame: contrastSolid.frame };
    }
  }

  const cornerL = locateCornerLFrame(rgba, width, height, lumaValues, darkThreshold, achromatic);
  const strictThreshold = minLuma + (maxLuma - minLuma) * DIM_FRAME_INK_RATIO;
  if (cornerL) {
    const gapChroma =
      Math.max(cornerL.white.r, cornerL.white.g, cornerL.white.b) -
      Math.min(cornerL.white.r, cornerL.white.g, cornerL.white.b);
    if (gapChroma <= 30) return { ok: true, frame: cornerL };
    const strictCorner = locateCornerLFrame(rgba, width, height, lumaValues, strictThreshold, achromatic);
    if (strictCorner) {
      const strictChroma =
        Math.max(strictCorner.white.r, strictCorner.white.g, strictCorner.white.b) -
        Math.min(strictCorner.white.r, strictCorner.white.g, strictCorner.white.b);
      if (strictChroma < gapChroma) return { ok: true, frame: strictCorner };
    }
    return { ok: true, frame: cornerL };
  }

  const solid = locateSolidFrame(rgba, width, height, lumaValues, darkThreshold);
  if (solid.ok) return solid;

  const strictCorner = locateCornerLFrame(rgba, width, height, lumaValues, strictThreshold, achromatic);
  if (strictCorner) return { ok: true, frame: strictCorner };
  const strictSolid = locateSolidFrame(rgba, width, height, lumaValues, strictThreshold);
  if (strictSolid.ok) return { ok: true, frame: strictSolid.frame };

  const ink = getOrComputeContrastInk(rgba, width, height);
  if (ink) {
    const contrastCorner = locateCornerLFrame(rgba, width, height, ink, 128, achromatic);
    if (contrastCorner) return { ok: true, frame: contrastCorner };
    const contrastSolid = locateSolidFrame(rgba, width, height, ink, 128);
    if (contrastSolid.ok) return { ok: true, frame: contrastSolid.frame };
  }
  return { ok: false, reason: strictSolid.reason ?? solid.reason };
}

export function contentFraction(
  rgba: Uint8ClampedArray,
  width: number,
  innerX: number,
  innerW: number,
  y: number,
  white: RgbRef,
  threshold = 70,
): number {
  let content = 0;
  for (let x = innerX; x < innerX + innerW; x += 2) {
    const idx = (y * width + x) * 4;
    const dr = rgba[idx] - white.r;
    const dg = rgba[idx + 1] - white.g;
    const db = rgba[idx + 2] - white.b;
    if (dr * dr + dg * dg + db * db > threshold * threshold) content++;
  }
  return content / Math.ceil(innerW / 2);
}

export function blackRuns(
  lumaValues: Uint8Array,
  width: number,
  y: number,
  x0: number,
  x1: number,
  darkThreshold: number,
): { start: number; end: number }[] {
  const runs: { start: number; end: number }[] = [];
  const rowOff = y * width;
  let start = -1;
  for (let x = x0; x < x1; x++) {
    const dark = lumaValues[rowOff + x] < darkThreshold;
    if (dark && start < 0) start = x;
    else if (!dark && start >= 0) {
      runs.push({ start, end: x - 1 });
      start = -1;
    }
  }
  if (start >= 0) runs.push({ start, end: x1 - 1 });
  return runs;
}

/**
 * Extracts dark runs directly from RGBA on one row when `frame.luma` was not
 * materialized (coarse-to-fine locator path).
 */
export function frameBlackRuns(
  frame: LocatedFrame,
  rgba: Uint8ClampedArray,
  width: number,
  y: number,
  x0: number,
  x1: number,
): { start: number; end: number }[] {
  if (frame.luma.length > 0) {
    return blackRuns(frame.luma, width, y, x0, x1, frame.darkThreshold);
  }
  const runs: { start: number; end: number }[] = [];
  const rowOff = y * width;
  const threshold = frame.darkThreshold;
  let start = -1;
  for (let x = x0; x < x1; x++) {
    const idx = (rowOff + x) * 4;
    const dark = luma(rgba[idx], rgba[idx + 1], rgba[idx + 2]) < threshold;
    if (dark && start < 0) start = x;
    else if (!dark && start >= 0) {
      runs.push({ start, end: x - 1 });
      start = -1;
    }
  }
  if (start >= 0) runs.push({ start, end: x1 - 1 });
  return runs;
}

/**
 * Ticks ride just outside the field polygon, one timing bar clear of the
 * lattice. Vertex chevrons hug the outside of that ring so the data edge, the
 * timing frame and the brackets read as one silhouette.
 */
export const SHAPED_RING_QUIET_RATIO = 0.28;

const overhangCache = new Map<string, number>();

export interface ShapedRingLayout {
  readonly geometry: LatticeGeometry;
  readonly field: Exclude<LatticeField, 'rect'>;
  readonly rows: number;
  readonly cols: number;
  readonly cellW: number;
  readonly gridW: number;
  readonly gridH: number;
  readonly rowPitch?: number;
  readonly cellH?: number;
  readonly mask?: Uint8Array;
}

export function isTriangleUp(row: number, col: number): boolean {
  return (row + col) % 2 === 0;
}

/**
 * Computes the exact maximum outward distance (in grid units) from the field
 * polygon edges to the outermost vertex of any kept cell, projected along each
 * edge's outward unit normal. Cached by layout key for fast decoder sweeps.
 */
export function shapedCellOverhang(options: ShapedRingLayout): number {
  const { geometry, field, rows, cols, cellW, gridW, gridH, rowPitch, cellH, mask } = options;
  const key = `${geometry}:${field}:${rows}:${cols}:${cellW.toFixed(3)}:${gridW.toFixed(3)}:${gridH.toFixed(3)}:${(rowPitch ?? 0).toFixed(3)}:${(cellH ?? 0).toFixed(3)}`;
  const cached = overhangCache.get(key);
  if (cached !== undefined) return cached;

  const { verts, normals, limit } = fieldShape(field);
  const { radX, radY } = shapedFieldRadii(gridW, gridH);
  const innerPts = verts.map(([nx, ny]) => [nx * radX, ny * radY] as const);

  const edges: Array<{ nx: number; ny: number; dist: number }> = [];
  for (let i = 0; i < innerPts.length; i++) {
    const a = innerPts[i];
    const b = innerPts[(i + 1) % innerPts.length];
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const len = Math.hypot(ex, ey) || 1;
    let nx = ey / len;
    let ny = -ex / len;
    let dist = a[0] * nx + a[1] * ny;
    if (dist < 0) {
      nx = -nx;
      ny = -ny;
      dist = -dist;
    }
    edges.push({ nx, ny, dist });
  }

  const root3 = Math.sqrt(3);
  const hexR = cellW / root3;
  const hexPitch = rowPitch ?? 1.5 * hexR;
  const triH = cellH ?? (cellW * root3) / 2;
  const triPitch = rowPitch ?? triH;
  const halfW = cellW / 2;

  const cxNorm = geometry === 'triangle' ? (cols + 1) / 2 : cols / 2;
  const cyNorm = rows / 2;

  const triFallbackMask =
    !mask && geometry === 'triangle' && field !== 4
      ? triangleShapedFieldMask(rows, cols, field)
      : undefined;
  const quadFallbackBounds =
    !mask && (geometry === 'hex' || geometry === 'square')
      ? quadEnvelopeRowBounds(geometry, rows, cols, field)
      : undefined;

  const isKept = (row: number, col: number): boolean => {
    if (mask) return Boolean(mask[row * cols + col]);
    if (triFallbackMask) return Boolean(triFallbackMask[row * cols + col]);
    if (quadFallbackBounds) {
      return col >= quadFallbackBounds[row * 2] && col <= quadFallbackBounds[row * 2 + 1];
    }
    const ny = (row + 0.5 - cyNorm) / cyNorm;
    const nx =
      geometry === 'hex'
        ? (col + 0.5 + (row % 2 === 1 ? 0.5 : 0) - (cols + 0.5) / 2) / ((cols + 0.5) / 2)
        : geometry === 'triangle'
          ? (col + 1 - cxNorm) / cxNorm
          : (col + 0.5 - cxNorm) / cxNorm;
    return normals.every(([ax, ay]) => nx * ax + ny * ay <= limit);
  };

  let maxOverhang = 0;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      if (!isKept(row, col)) continue;

      if (geometry === 'square') {
        const x = -gridW / 2 + (col + 0.5) * cellW;
        const y = -gridH / 2 + (row + 0.5) * cellW;
        for (const e of edges) {
          const support = halfW * (Math.abs(e.nx) + Math.abs(e.ny));
          const over = x * e.nx + y * e.ny + support - e.dist;
          if (over > maxOverhang) maxOverhang = over;
        }
      } else if (geometry === 'hex') {
        const x = -gridW / 2 + (col + 0.5 + (row % 2 === 1 ? 0.5 : 0)) * cellW;
        const y = -gridH / 2 + hexR + row * hexPitch;
        const hh = hexR / 2;
        const vxs = [0, halfW, halfW, 0, -halfW, -halfW];
        const vys = [-hexR, -hh, hh, hexR, hh, -hh];
        for (const e of edges) {
          let support = -Infinity;
          for (let v = 0; v < 6; v++) {
            const p = vxs[v] * e.nx + vys[v] * e.ny;
            if (p > support) support = p;
          }
          const over = x * e.nx + y * e.ny + support - e.dist;
          if (over > maxOverhang) maxOverhang = over;
        }
      } else {
        const up = isTriangleUp(row, col);
        const bandTop = -gridH / 2 + row * triPitch;
        // Triangle callers pass the timing-bar pitch (half a triangle base) as `cellW`.
        const triCellW = cellW * 2;
        const x = -gridW / 2 + ((col + 1) * triCellW) / 2;
        const vxs = up ? [x, x + cellW, x - cellW] : [x - cellW, x + cellW, x];
        const vys = up
          ? [bandTop, bandTop + triH, bandTop + triH]
          : [bandTop, bandTop, bandTop + triH];
        for (const e of edges) {
          let maxProj = -Infinity;
          for (let v = 0; v < 3; v++) {
            const p = vxs[v] * e.nx + vys[v] * e.ny;
            if (p > maxProj) maxProj = p;
          }
          const over = maxProj - e.dist;
          if (over > maxOverhang) maxOverhang = over;
        }
      }
    }
  }

  const result = Math.max(0, maxOverhang);
  overhangCache.set(key, result);
  return result;
}

/**
 * Exact centre-line offset from the field polygon to the timing ring for a given layout,
 * ensuring a constant `SHAPED_RING_QUIET_RATIO * cellW` clear band beyond the outermost
 * real cell vertex. Falls back to the legacy default only when no layout metadata is passed.
 */
export function shapedTickOffset(
  cellW: number,
  tickH: number,
  geometryOrLayout?: LatticeGeometry | ShapedRingLayout,
): number {
  if (geometryOrLayout && typeof geometryOrLayout === 'object') {
    if (geometryOrLayout.geometry === 'triangle' && geometryOrLayout.field === 3) {
      return cellW * 2 * SHAPED_RING_QUIET_RATIO + tickH * 0.5;
    }
    const overhang = shapedCellOverhang(geometryOrLayout);
    const quietUnit = geometryOrLayout.geometry === 'triangle' ? cellW * 2 : cellW;
    return overhang + quietUnit * SHAPED_RING_QUIET_RATIO + tickH * 0.5;
  }
  const factor = geometryOrLayout === 'triangle' ? 0.9 : 0.7;
  return cellW * factor + tickH * 0.5;
}

/** Half-extent of the field polygon: the outline touches the lattice it masks. */
export function shapedFieldRadii(gridW: number, gridH: number): { radX: number; radY: number } {
  return { radX: gridW / 2, radY: gridH / 2 };
}

/**
 * Timing bars share the corner brackets' centre line and stop clear of their
 * arms, so the border reads as one dashed frame between the finders.
 * `offset` is grid edge to bar near edge, `clear` is corner to first bar along
 * the edge, and `stripToGrid` is bar outer edge to grid edge — all in the same
 * units as the inputs.
 */
export function cornerTimingGeometry(options: {
  readonly frame: number;
  readonly gutter: number;
  readonly innerW: number;
  readonly innerH: number;
  readonly cellW: number;
  readonly barH: number;
}): { offset: number; clear: number; stripToGrid: number } {
  const { frame, gutter, innerW, innerH, cellW, barH } = options;
  const thick = frame * CORNER_L_THICK_RATIO;
  const arm = Math.max(thick * 2.8, Math.min(innerW, innerH) * 0.16);
  const stripToGrid = frame + gutter - thick / 2 + barH / 2;
  return {
    offset: stripToGrid - barH,
    clear: Math.max(0, arm + thick * 0.5 + cellW * 0.25 - (frame + gutter)),
    stripToGrid,
  };
}

/**
 * Longest run of equal-width bars with equal gaps. Timing rings share their
 * scanline with corner finders, so the finder arms must never inflate the run
 * count.
 */
export function timingBarSlice(
  allRuns: readonly { start: number; end: number }[],
): { start: number; end: number }[] {
  let bestStart = 0;
  let bestEnd = 0;
  let s = 0;
  while (s <= allRuns.length - 4) {
    const w0 = allRuns[s].end - allRuns[s].start + 1;
    if (w0 <= 3) {
      s++;
      continue;
    }
    let e = s + 1;
    while (e < allRuns.length) {
      const w = allRuns[e].end - allRuns[e].start + 1;
      const gap = allRuns[e].start - allRuns[e - 1].end - 1;
      if (Math.abs(w - w0) > w0 * 0.35 || Math.abs(gap - w0) > w0 * 0.45) break;
      e++;
    }
    if (e - s >= 4 && e - s > bestEnd - bestStart) {
      bestStart = s;
      bestEnd = e;
    }
    s = Math.max(s + 1, e);
  }
  if (bestEnd - bestStart < 4) return [];
  return allRuns.slice(bestStart, bestEnd);
}

/**
 * Alternating timing bars on all four sides of a rectangular field. They ride
 * the corner-finder centre line, centred between the finder arms, with the
 * bar-to-lattice gap on the inner side.
 */
export function renderTimingBarsSvg(options: {
  readonly gridX: number;
  readonly gridY: number;
  readonly gridW: number;
  readonly gridH: number;
  readonly cellW: number;
  readonly barH: number;
  readonly offset: number;
  readonly clear: number;
  readonly colour: string;
  readonly radius?: number;
}): string {
  const { gridX, gridY, gridW, gridH, cellW, barH, offset, clear, colour, radius } = options;
  const f = (v: number) => `${+v.toFixed(3)}`;
  const rx = radius ? ` rx="${f(radius)}"` : '';
  const rect = (x: number, y: number, w: number, h: number) =>
    `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}"${rx} fill="${colour}"/>`;
  const top: string[] = [];
  const bottom: string[] = [];
  const left: string[] = [];
  const right: string[] = [];

  // Centre the dash series between the two corner brackets instead of letting
  // the last gap absorb the remainder.
  const place = (x0: number, y0: number, span: number, vertical: boolean): string[] => {
    const usable = span - 2 * clear;
    if (usable < cellW) return [];
    const count = Math.floor((usable - cellW) / (2 * cellW)) + 1;
    const shift = (usable - ((count - 1) * 2 * cellW + cellW)) / 2;
    const out: string[] = [];
    for (let i = 0; i < count; i++) {
      const along = clear + shift + i * 2 * cellW;
      out.push(
        vertical
          ? rect(x0, y0 + along, barH, cellW)
          : rect(x0 + along, y0, cellW, barH),
      );
    }
    return out;
  };

  top.push(...place(gridX, gridY - offset - barH, gridW, false));
  bottom.push(...place(gridX, gridY + gridH + offset, gridW, false));
  left.push(...place(gridX - offset - barH, gridY, gridH, true));
  right.push(...place(gridX + gridW + offset, gridY, gridH, true));
  return (
    `<g data-cosmac-timing="top">${top.join('')}</g>` +
    `<g data-cosmac-timing="right">${right.join('')}</g>` +
    `<g data-cosmac-timing="bottom">${bottom.join('')}</g>` +
    `<g data-cosmac-timing="left">${left.join('')}</g>`
  );
}

function perimeterTicks(
  innerPts: readonly (readonly [number, number])[],
  cx: number,
  cy: number,
  tickCount: number,
  cellW: number,
  tickH: number,
  offset: number,
  finderColor: string,
  cornerClear = 0,
): string {
  const tickW = cellW * 0.85;
  const f = (v: number) => `${+v.toFixed(3)}`;
  const n = innerPts.length;
  const segLens: number[] = [];
  let totalLen = 0;
  for (let i = 0; i < n; i++) {
    const a = innerPts[i];
    const b = innerPts[(i + 1) % n];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    segLens.push(len);
    totalLen += len;
  }
  if (totalLen <= 0) return '';

  const out: string[] = [];
  // Every side carries ticks between its two vertex brackets. The marks span
  // the edge from corner to corner, leaving one small clearance at each end so
  // adjacent edges' end marks never touch.
  let walked = 0;
  for (let i = 0; i < n; i++) {
    const len = segLens[i];
    const count =
      Math.floor(((walked + len) / totalLen) * tickCount) - Math.floor((walked / totalLen) * tickCount);
    walked += len;
    if (count <= 0) continue;
    const a = innerPts[i];
    const b = innerPts[(i + 1) % n];
    const tx = (b[0] - a[0]) / (len || 1);
    const ty = (b[1] - a[1]) / (len || 1);
    const deg = (Math.atan2(ty, tx) * 180) / Math.PI;
    // First tick must clear the bracket arm; capping that fraction (the old
    // 0.3) put ticks inside the arm on short edges, merging tick and bracket
    // into one blob. Bound by tick spacing instead so ticks never overlap
    // each other either.
    const tickGap = cellW * 0.2;
    const availLen = Math.max(0, len - 2 * (cornerClear + tickGap));
    const localTickW =
      count > 0
        ? Math.min(tickW, Math.max(tickH * 0.6, (availLen - (count - 1) * tickGap) / count))
        : tickW;
    const needClear = (cornerClear + localTickW * 0.5 + tickGap) / (len || 1);
    const maxClear =
      count > 1
        ? Math.max(0, 0.5 - ((count - 1) * (localTickW + tickGap)) / (2 * (len || 1)))
        : 0.5;
    const clearT = Math.min(needClear, maxClear);
    for (let j = 0; j < count; j++) {
      const t = count === 1 ? 0.5 : clearT + (j / (count - 1)) * (1 - 2 * clearT);
      const x = a[0] + (b[0] - a[0]) * t;
      const y = a[1] + (b[1] - a[1]) * t;
      let nx = ty;
      let ny = -tx;
      if (nx * (x - cx) + ny * (y - cy) < 0) {
        nx = -nx;
        ny = -ny;
      }
      out.push(
        `<rect x="${f(-localTickW / 2)}" y="${f(-tickH / 2)}" width="${f(localTickW)}" height="${f(tickH)}" rx="${f(tickH * 0.25)}" transform="translate(${f(x + nx * offset)},${f(y + ny * offset)}) rotate(${f(deg)})" fill="${finderColor}"/>`,
      );
    }
  }
  return out.join('');
}

function circularPerimeterTicks(
  arcVerts: readonly (readonly [number, number])[],
  cx: number,
  cy: number,
  radiusX: number,
  radiusY: number,
  tickCount: number,
  cellW: number,
  tickH: number,
  finderColor: string,
  cornerClear: number,
): string {
  const tickW = cellW * 0.85;
  const f = (v: number) => `${+v.toFixed(3)}`;
  const n = arcVerts.length;
  if (n < 3) return '';
  const angles = arcVerts.map(([x, y]) => Math.atan2(y - cy, x - cx)).sort((a, b) => a - b);
  const out: string[] = [];
  const tickGap = cellW * 0.25;

  const localRadiusAt = (ang: number) =>
    Math.hypot(radiusX * -Math.sin(ang), radiusY * Math.cos(ang)) || 1;
  for (let i = 0; i < n; i++) {
    const a0 = angles[i];
    const a1 = i === n - 1 ? angles[0] + Math.PI * 2 : angles[i + 1];
    const span = a1 - a0;
    const count =
      Math.floor(((i + 1) / n) * tickCount) - Math.floor((i / n) * tickCount);
    if (count <= 0) continue;
    const mid = (a0 + a1) / 2;
    const clear0 = (cornerClear + tickW * 0.5 + tickGap) / localRadiusAt(a0);
    const clear1 = (cornerClear + tickW * 0.5 + tickGap) / localRadiusAt(a1);
    const usable = Math.max(0, span - clear0 - clear1);
    // On wide ellipses (e.g. triangle 40x86 / 59x126) ticks at 0°/180° can pack
    // closer than tickW and fuse into a solid bar; slim them only in tight sectors.
    const localTickW =
      count > 1
        ? Math.min(tickW, Math.max(tickH * 0.5, ((usable * localRadiusAt(mid)) / (count - 1)) * 0.6))
        : tickW;
    for (let j = 0; j < count; j++) {
      const a = count === 1 ? mid : a0 + clear0 + (j / (count - 1)) * usable;
      const x = cx + radiusX * Math.cos(a);
      const y = cy + radiusY * Math.sin(a);
      const tx = -radiusX * Math.sin(a);
      const ty = radiusY * Math.cos(a);
      const deg = (Math.atan2(ty, tx) * 180) / Math.PI;
      out.push(
        `<rect x="${f(-localTickW / 2)}" y="${f(-tickH / 2)}" width="${f(localTickW)}" height="${f(tickH)}" rx="${f(tickH * 0.25)}" transform="translate(${f(x)},${f(y)}) rotate(${f(deg)})" fill="${finderColor}"/>`,
      );
    }
  }
  return out.join('');
}

/** Move every edge of a convex pixel polygon `dist` outward. */
function offsetPolygon(
  pts: readonly (readonly [number, number])[],
  dist: number,
): readonly (readonly [number, number])[] {
  const n = pts.length;
  const cx = pts.reduce((s, p) => s + p[0], 0) / n;
  const cy = pts.reduce((s, p) => s + p[1], 0) / n;
  return pts.map((p, i) => {
    const a = pts[(i - 1 + n) % n];
    const b = pts[(i + 1) % n];
    const ax = a[0] - p[0];
    const ay = a[1] - p[1];
    const bx = b[0] - p[0];
    const by = b[1] - p[1];
    const la = Math.hypot(ax, ay) || 1;
    const lb = Math.hypot(bx, by) || 1;
    let ux = ax / la + bx / lb;
    let uy = ay / la + by / lb;
    const ul = Math.hypot(ux, uy) || 1;
    ux /= ul;
    uy /= ul;
    if (ux * (cx - p[0]) + uy * (cy - p[1]) < 0) {
      ux = -ux;
      uy = -uy;
    }
    const half = Math.acos(Math.max(-1, Math.min(1, (ax * bx + ay * by) / (la * lb)))) / 2;
    const reach = dist / Math.max(0.2, Math.sin(half));
    return [p[0] - ux * reach, p[1] - uy * reach] as const;
  });
}

/**
 * Computes the exact bounding vertices of the kept equilateral triangle for
 * `geometry === 'triangle' && field === 3` in grid coordinates (origin at gridX, gridY).
 * Shared by `renderShapedFieldSvg` and `locateShapedTriangle` so encoder and
 * decoder align identically with zero overhang.
 */
export function equilateralTriangleLocalVerts(
  rows: number,
  cols: number,
  triCellW: number,
  triH: number,
  triPitch: number,
): readonly (readonly [number, number])[] | null {
  let topRow = -1;
  let topFirst = 0;
  let topLast = 0;
  let apexCol = -1;
  for (let r = 0; r < rows; r++) {
    const b = triangleEquilateralRowBounds(rows, cols, r);
    if (!b) continue;
    if (topRow < 0) {
      topRow = r;
      topFirst = b[0];
      topLast = b[1];
    }
    apexCol = b[0];
  }
  if (topRow < 0 || apexCol < 0) return null;
  const topY = topRow * triPitch;
  const bottomY = (rows - 1) * triPitch + triH;
  const topLeftX = (topFirst * triCellW) / 2;
  const topRightX = ((topLast + 2) * triCellW) / 2;
  const apexX = ((apexCol + 1) * triCellW) / 2;
  return [
    [topRightX, topY],
    [apexX, bottomY],
    [topLeftX, topY],
  ];
}

let shapedClipSeq = 0;

export function renderShapedFieldSvg(options: {
  readonly field: Exclude<LatticeField, 'rect'>;
  readonly gridX: number;
  readonly gridY: number;
  readonly gridW: number;
  readonly gridH: number;
  readonly cellW: number;
  readonly frame: number;
  readonly barH: number;
  readonly cols: number;
  readonly width: number;
  readonly height: number;
  readonly painted: string;
  readonly finderColor: string;
  readonly finderShape?: LatticeFinderShape;
  readonly background: string;
  readonly pixelSize?: number;
  readonly dataAttr: string;
  readonly geometry?: LatticeGeometry;
  readonly rows?: number;
  readonly rowPitch?: number;
  readonly cellH?: number;
  readonly mask?: Uint8Array;
}): string {
  const {
    field,
    gridX,
    gridY,
    gridW,
    gridH,
    cellW,
    frame,
    barH,
    cols,
    painted,
    finderColor,
    finderShape = 'sharp',
    background,
    pixelSize,
    dataAttr,
    geometry,
    rows,
    rowPitch,
    cellH,
    mask,
  } = options;
  const f = (v: number) => `${+v.toFixed(3)}`;
  const { verts } = fieldShape(field);
  const cx = gridX + gridW / 2;
  const cy = gridY + gridH / 2;
  const { radX, radY } = shapedFieldRadii(gridW, gridH);
  const toPx = (nx: number, ny: number): readonly [number, number] => [cx + nx * radX, cy + ny * radY];
  let innerPts: readonly (readonly [number, number])[] = verts.map(([nx, ny]) => toPx(nx, ny));
  let isExactEquilateralTriangle = false;
  if (geometry === 'triangle' && field === 3 && rows !== undefined) {
    const triCellW = cellW * 2;
    const triH = cellH ?? (triCellW * Math.sqrt(3)) / 2;
    const triPitch = rowPitch ?? triH;
    const local = equilateralTriangleLocalVerts(rows, cols, triCellW, triH, triPitch);
    if (local) {
      innerPts = local.map(([lx, ly]) => [gridX + lx, gridY + ly] as const);
      isExactEquilateralTriangle = true;
    }
  }
  const framePts =
    field === 'circle' ? fieldShape(12).verts.map(([nx, ny]) => toPx(nx, ny)) : innerPts;
  const centroid: readonly [number, number] = isExactEquilateralTriangle
    ? [
        (innerPts[0][0] + innerPts[1][0] + innerPts[2][0]) / 3,
        (innerPts[0][1] + innerPts[1][1] + innerPts[2][1]) / 3,
      ]
    : [cx, cy];
  const layout: ShapedRingLayout | undefined =
    geometry && rows !== undefined
      ? { geometry, field, rows, cols, cellW, gridW, gridH, rowPitch, cellH, mask }
      : undefined;
  const overhang = isExactEquilateralTriangle ? 0 : layout ? shapedCellOverhang(layout) : cellW * 0.55;
  const quietUnit = geometry === 'triangle' ? cellW * 2 : cellW;
  const ringOffset = layout
    ? overhang + quietUnit * SHAPED_RING_QUIET_RATIO + barH * 0.5
    : shapedTickOffset(cellW, barH, geometry);
  const thickness = frame * 0.42;
  const bracketOffset = ringOffset;
  const vfVertices = offsetPolygon(framePts, bracketOffset);

  // Background follows the shape frame instead of filling the square viewBox,
  // so exports and previews keep the symbol silhouette on any page. A circle's
  // vertex brackets sit on a hexagon, so its backdrop stays round and expands
  // far enough to cover their mitered outer corners.
  const backdropMargin = cellW * 0.5;
  const backdropFrameOffset =
    field === 'circle'
      ? Math.max(
          ringOffset + barH * 0.5,
          bracketOffset / Math.cos(Math.PI / 12) + thickness / (2 * Math.cos(Math.PI / 12)),
        )
      : ringOffset + barH * 0.5;
  const backdropRing = offsetPolygon(innerPts, backdropFrameOffset + backdropMargin);
  const backdropPolys = [backdropRing];

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of backdropPolys.flat()) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }

  const padOut = cellW * 0.5;
  const vx0 = minX - padOut;
  const vy0 = minY - padOut;
  const vx1 = maxX + padOut;
  const vy1 = maxY + padOut;
  const vw = vx1 - vx0;
  const vh = vy1 - vy0;
  let minEdge = Infinity;
  for (let i = 0; i < vfVertices.length; i++) {
    const a = vfVertices[i];
    const b = vfVertices[(i + 1) % vfVertices.length];
    minEdge = Math.min(minEdge, Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  let minInnerEdge = Infinity;
  for (let i = 0; i < framePts.length; i++) {
    const a = framePts[i];
    const b = framePts[(i + 1) % framePts.length];
    minInnerEdge = Math.min(minInnerEdge, Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const tickW = cellW * 0.85;
  const armLength = Math.min(
    Math.min(vw, vh) * 0.055,
    minEdge / 3,
    Math.max(cellW * 0.35, minInnerEdge / 2 - tickW / 2 - cellW * 0.25),
  );
  const sizeAttr = pixelSize ? ` width="${pixelSize}" height="${f((pixelSize * vh) / vw)}"` : '';
  const isCircle = field === 'circle';
  const viewfinders = isCircle
    ? renderCircularViewfindersSvg({
        vertices: framePts,
        centroid,
        radiusX: radX + ringOffset,
        radiusY: radY + ringOffset,
        finderColor,
        finderShape,
        armLength,
        thickness,
      })
    : renderPolygonViewfindersSvg({
        vertices: vfVertices,
        centroid,
        finderColor,
        finderShape,
        armLength,
        thickness,
        inset: 0,
      });
  const backdropD = backdropPolys
    .map((pts) => `M${pts.map(([x, y]) => `${f(x)},${f(y)}`).join('L')}Z`)
    .join('');
  const fieldPath = `M${innerPts.map(([x, y]) => `${f(x)},${f(y)}`).join('L')}Z`;
  // Clip just beyond the exact maximum cell vertex overhang so no boundary
  // module is ever sliced off while still stopping cleanly short of the ring.
  const clipPts = offsetPolygon(innerPts, overhang + cellW * 0.04);
  const clipPath = `M${clipPts.map(([x, y]) => `${f(x)},${f(y)}`).join('L')}Z`;
  const clipId = `cosmac-field-clip-${shapedClipSeq++}`;

  const tickCount = Math.max(6, cols);
  const ticks = isCircle
    ? circularPerimeterTicks(
        framePts,
        cx,
        cy,
        radX + ringOffset,
        radY + ringOffset,
        tickCount,
        cellW,
        barH,
        finderColor,
        armLength,
      )
    : perimeterTicks(framePts, cx, cy, tickCount, cellW, barH, ringOffset, finderColor, armLength);

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f(vx0)} ${f(vy0)} ${f(vw)} ${f(vh)}"${sizeAttr} ${dataAttr}>` +
    `<path d="${backdropD}" fill="${background}" data-qrafix-background="true"/>` +
    `<path d="${fieldPath}" fill="${background}" data-cosmac-field-outline="true"/>` +
    `<defs><clipPath id="${clipId}"><path d="${clipPath}"/></clipPath></defs>` +
    `<g clip-path="url(#${clipId})">${painted}</g>` +
    viewfinders +
    ticks +
    '</svg>'
  );
}

export interface ShapedContour {
  readonly cx: number;
  readonly cy: number;
  readonly ticks: readonly TickPoint[];
  readonly vertexCount: number;
  readonly cols: number;
  readonly white: RgbRef;
  readonly black: RgbRef;
}

export interface TickPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * Least-squares scale (pixels per lattice unit) from the timing ticks: they ride
 * the inner field polygon at a fixed outward offset, so their radius does not
 * depend on the locator margin.
 */
export function timingTickScale(
  ticks: readonly TickPoint[],
  cx: number,
  cy: number,
  verts: readonly (readonly [number, number])[],
  radiusXUnits: number,
  radiusYUnits: number,
  offsetUnits: number,
): number | null {
  let sumWW = 0;
  let sumWR = 0;
  for (const tick of ticks) {
    const dx = tick.x - cx;
    const dy = tick.y - cy;
    const r = Math.hypot(dx, dy);
    if (r < 1) continue;
    const ux = dx / r;
    const uy = dy / r;
    let bestT = Infinity;
    let edgeNx = 0;
    let edgeNy = 0;
    for (let i = 0, j = verts.length - 1; i < verts.length; j = i++) {
      const ax = verts[j][0] * radiusXUnits;
      const ay = verts[j][1] * radiusYUnits;
      const bx = verts[i][0] * radiusXUnits;
      const by = verts[i][1] * radiusYUnits;
      const sx = bx - ax;
      const sy = by - ay;
      const denom = ux * sy - uy * sx;
      if (Math.abs(denom) < 1e-9) continue;
      const t = (ax * sy - ay * sx) / denom;
      const u = (ax * uy - ay * ux) / denom;
      if (t > 0 && u >= -1e-4 && u <= 1 + 1e-4 && t < bestT) {
        bestT = t;
        const len = Math.hypot(sx, sy) || 1;
        edgeNx = sy / len;
        edgeNy = -sx / len;
      }
    }
    if (!Number.isFinite(bestT)) continue;
    // The tick rides `offsetUnits` outside the edge along its normal, so along the
    // ray the extra distance is offset / cos(angle between ray and normal).
    const outward = edgeNx * ux + edgeNy * uy;
    if (outward < 0.2) continue;
    const w = bestT + offsetUnits / outward;
    sumWW += w * w;
    sumWR += w * r;
  }
  return sumWW > 0 ? sumWR / sumWW : null;
}

function convexHullPoints<T extends { x: number; y: number }>(points: readonly T[]): T[] {
  if (points.length < 3) return [...points];
  const sorted = [...points].sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
  const cross = (o: T, a: T, b: T) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: T[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: T[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

let contourLuma = new Uint8Array(0);
let contourSeen = new Uint8Array(0);
let contourStack = new Int32Array(0);

function ensureContourScratch(pixelCount: number) {
  if (contourLuma.length < pixelCount) {
    contourLuma = new Uint8Array(pixelCount);
    contourSeen = new Uint8Array(pixelCount);
    contourStack = new Int32Array(pixelCount);
  } else {
    contourSeen.fill(0, 0, pixelCount);
  }
  return { lumaValues: contourLuma, seen: contourSeen, stack: contourStack };
}

export function locateShapedContour(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): { ok: true; contour: ShapedContour } | { ok: false; reason: string } {
  const cache = activeFrameCache?.rgba === rgba ? activeFrameCache : null;
  if (cache) {
    if (cache.contour) return cache.contour;
    if (cache.fastPass) {
      if (!cache.coarseContour) {
        const step = Math.min(width, height) >= 600 ? 2 : 1;
        cache.coarseContour = shapedContourPass(rgba, width, height, undefined, step);
      }
      return cache.coarseContour;
    }
    return (cache.contour ??= locateShapedContourUncached(rgba, width, height));
  }
  return locateShapedContourUncached(rgba, width, height);
}

function locateShapedContourUncached(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): { ok: true; contour: ShapedContour } | { ok: false; reason: string } {
  const primary = shapedContourPass(rgba, width, height);
  if (primary.ok) return primary;
  const ink = getOrComputeContrastInk(rgba, width, height);
  if (!ink) return primary;
  const fallback = shapedContourPass(rgba, width, height, { ink, threshold: 128 });
  return fallback.ok ? fallback : primary;
}

/**
 * Component pass of the shaped locator. `preset` swaps the ink map and cut so
 * the same gates run on a contrast map instead of luma; `step` enables coarse
 * subsampling during the fast pass while reporting full-res coordinates.
 */
function shapedContourPass(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  preset?: { readonly ink: Uint8Array; readonly threshold: number },
  step = 1,
): { ok: true; contour: ShapedContour } | { ok: false; reason: string } {
  const effectiveStep = preset ? 1 : Math.max(1, step);
  const cw = effectiveStep > 1 ? Math.floor(width / effectiveStep) : width;
  const ch = effectiveStep > 1 ? Math.floor(height / effectiveStep) : height;
  const pixelCount = cw * ch;
  const cachedFullLuma =
    !preset && effectiveStep === 1 && activeFrameCache?.rgba === rgba ? activeFrameCache.luma : undefined;
  const { lumaValues: lumaScratch, seen, stack } = ensureContourScratch(pixelCount);
  const lumaValues = preset?.ink ?? cachedFullLuma?.data ?? lumaScratch;
  let darkThreshold = preset?.threshold ?? 0;
  if (!preset) {
    if (cachedFullLuma) {
      if (cachedFullLuma.max - cachedFullLuma.min < 40) return { ok: false, reason: 'no contrast' };
      darkThreshold = (cachedFullLuma.min + cachedFullLuma.max) / 2;
    } else if (effectiveStep === 1) {
      let minLuma = 255;
      let maxLuma = 0;
      for (let i = 0, p = 0; i < pixelCount; i++, p += 4) {
        const value = fastLuma(rgba[p], rgba[p + 1], rgba[p + 2]);
        lumaValues[i] = value;
        if (value < minLuma) minLuma = value;
        if (value > maxLuma) maxLuma = value;
      }
      if (maxLuma - minLuma < 40) return { ok: false, reason: 'no contrast' };
      darkThreshold = (minLuma + maxLuma) / 2;
    } else {
      let minLuma = 255;
      let maxLuma = 0;
      for (let cy = 0; cy < ch; cy++) {
        const srcRow = cy * effectiveStep * width;
        const dstRow = cy * cw;
        for (let cx = 0; cx < cw; cx++) {
          const p = (srcRow + cx * effectiveStep) * 4;
          const value = fastLuma(rgba[p], rgba[p + 1], rgba[p + 2]);
          lumaValues[dstRow + cx] = value;
          if (value < minLuma) minLuma = value;
          if (value > maxLuma) maxLuma = value;
        }
      }
      if (maxLuma - minLuma < 40) return { ok: false, reason: 'no contrast' };
      darkThreshold = (minLuma + maxLuma) / 2;
    }
  }

  const minDim = Math.min(width, height);
  const maxComp = Math.floor(minDim * 0.25);

  interface Comp {
    bx0: number;
    by0: number;
    bx1: number;
    by1: number;
    cx: number;
    cy: number;
    count: number;
    fill: number;
  }
  const chevrons: Comp[] = [];
  const vCandidates: Comp[] = [];
  const ticks: Comp[] = [];
  const areaScale = effectiveStep * effectiveStep;
  const halfStep = (effectiveStep - 1) * 0.5;

  for (let start = 0; start < pixelCount; start++) {
    if (seen[start] || lumaValues[start] >= darkThreshold) continue;
    seen[start] = 1;
    let sp = 0;
    stack[sp++] = start;
    let bx0 = cw;
    let by0 = ch;
    let bx1 = -1;
    let by1 = -1;
    let sumX = 0;
    let sumY = 0;
    let count = 0;

    while (sp > 0) {
      const index = stack[--sp];
      const y = (index / cw) | 0;
      const x = index - y * cw;
      count++;
      sumX += x;
      sumY += y;
      if (x < bx0) bx0 = x;
      if (x > bx1) bx1 = x;
      if (y < by0) by0 = y;
      if (y > by1) by1 = y;
      if (x > 0 && !seen[index - 1] && lumaValues[index - 1] < darkThreshold) {
        seen[index - 1] = 1;
        stack[sp++] = index - 1;
      }
      if (x < cw - 1 && !seen[index + 1] && lumaValues[index + 1] < darkThreshold) {
        seen[index + 1] = 1;
        stack[sp++] = index + 1;
      }
      if (y > 0 && !seen[index - cw] && lumaValues[index - cw] < darkThreshold) {
        seen[index - cw] = 1;
        stack[sp++] = index - cw;
      }
      if (y < ch - 1 && !seen[index + cw] && lumaValues[index + cw] < darkThreshold) {
        seen[index + cw] = 1;
        stack[sp++] = index + cw;
      }
    }

    const rawBw = bx1 - bx0 + 1;
    const rawBh = by1 - by0 + 1;
    const fill = count / (rawBw * rawBh);
    const fullBx0 = bx0 * effectiveStep;
    const fullBy0 = by0 * effectiveStep;
    const fullBx1 = bx1 * effectiveStep + effectiveStep - 1;
    const fullBy1 = by1 * effectiveStep + effectiveStep - 1;
    const bw = fullBx1 - fullBx0 + 1;
    const bh = fullBy1 - fullBy0 + 1;
    const comp: Comp = {
      bx0: fullBx0,
      by0: fullBy0,
      bx1: fullBx1,
      by1: fullBy1,
      cx: (sumX / count) * effectiveStep + halfStep,
      cy: (sumY / count) * effectiveStep + halfStep,
      count: count * areaScale,
      fill,
    };

    if (bw >= 6 && bh >= 6 && bw <= maxComp && bh <= maxComp && fill < 0.82) {
      vCandidates.push(comp);
    }
    if (bw >= 2 && bh >= 2 && bw <= minDim * 0.08 && bh <= minDim * 0.08 && fill >= 0.3) {
      if (preset) {
        ticks.push(comp);
      } else {
        const cp = (Math.min(height - 1, Math.round(comp.cy)) * width + Math.min(width - 1, Math.round(comp.cx))) * 4;
        const r = rgba[cp];
        const g = rgba[cp + 1];
        const b = rgba[cp + 2];
        const hi = r > g ? (r > b ? r : b) : g > b ? g : b;
        const lo = r < g ? (r < b ? r : b) : g < b ? g : b;
        if (hi - lo < 55) ticks.push(comp);
      }
    }
  }

  if (vCandidates.length < 3) return { ok: false, reason: 'no vertex viewfinders' };

  const tickMedianArea = median(ticks.map((t) => t.count));
  let candMinX = width;
  let candMaxX = -1;
  let candMinY = height;
  let candMaxY = -1;
  for (const c of vCandidates) {
    if (c.bx0 < candMinX) candMinX = c.bx0;
    if (c.bx1 > candMaxX) candMaxX = c.bx1;
    if (c.by0 < candMinY) candMinY = c.by0;
    if (c.by1 > candMaxY) candMaxY = c.by1;
  }
  const roughCx0 = (candMinX + candMaxX) / 2;
  const roughCy0 = (candMinY + candMaxY) / 2;
  const sampleContourLuma = (px: number, py: number): number => {
    const sx = Math.min(cw - 1, Math.max(0, Math.floor(px / effectiveStep)));
    const sy = Math.min(ch - 1, Math.max(0, Math.floor(py / effectiveStep)));
    return lumaValues[sy * cw + sx];
  };
  for (const c of vCandidates) {
    const bw = c.bx1 - c.bx0 + 1;
    const bh = c.by1 - c.by0 + 1;
    const aspect = Math.max(bw, bh) / Math.max(1, Math.min(bw, bh));
    const boxMidX = (c.bx0 + c.bx1) / 2;
    const boxMidY = (c.by0 + c.by1) / 2;
    const centroidOffset =
      Math.hypot(c.cx - boxMidX, c.cy - boxMidY) / Math.max(1, Math.min(bw, bh));
    const midX = Math.round(boxMidX);
    const midY = Math.round(boxMidY);
    // Centrosymmetric dual-channel cells (dots/squares/crosses with a white
    // center pip) have light midpoints with centroidOffset ~0.00–0.02, while
    // every corner chevron / L-bracket is skewed toward its apex (>= 0.07).
    if (sampleContourLuma(midX, midY) >= darkThreshold && centroidOffset >= 0.04) {
      chevrons.push(c);
      continue;
    }
    // 90-degree corner L-brackets hugging a square field (field=4) can have
    // their bounding-box midpoint land on the dark corner data cell; verify
    // perpendicular L-arms via edgeDarkFraction so they are not dropped.
    if (c.fill < 0.48 && aspect < 1.55 && centroidOffset >= 0.14) {
      const sx0 = Math.max(0, Math.floor(c.bx0 / effectiveStep));
      const sy0 = Math.max(0, Math.floor(c.by0 / effectiveStep));
      const sx1 = Math.min(cw - 1, Math.floor(c.bx1 / effectiveStep));
      const sy1 = Math.min(ch - 1, Math.floor(c.by1 / effectiveStep));
      const reach = Math.max(1, Math.min(12, Math.round(Math.min(sx1 - sx0 + 1, sy1 - sy0 + 1) * 0.25)));
      const tD = edgeDarkFraction(lumaValues, cw, ch, darkThreshold, sx0, sy0, sx1, sy0, 0, 1, reach);
      const bD = edgeDarkFraction(lumaValues, cw, ch, darkThreshold, sx0, sy1, sx1, sy1, 0, -1, reach);
      const lD = edgeDarkFraction(lumaValues, cw, ch, darkThreshold, sx0, sy0, sx0, sy1, 1, 0, reach);
      const rD = edgeDarkFraction(lumaValues, cw, ch, darkThreshold, sx1, sy0, sx1, sy1, -1, 0, reach);
      const isCornerL =
        (tD >= 0.7 && lD >= 0.7 && bD < 0.96 && rD < 0.96) ||
        (tD >= 0.7 && rD >= 0.7 && bD < 0.96 && lD < 0.96) ||
        (bD >= 0.7 && lD >= 0.7 && tD < 0.96 && rD < 0.96) ||
        (bD >= 0.7 && rD >= 0.7 && tD < 0.96 && lD < 0.96);
      if (isCornerL) {
        chevrons.push(c);
        continue;
      }
    }
    // Rotated timing ticks are centrosymmetric (centroidOffset ~0.01) while obtuse
    // octagon/triangle chevrons skew toward their apex (centroidOffset >= 0.08).
    const chevronSized =
      c.fill < 0.58 &&
      ((c.fill < 0.5 && centroidOffset >= 0.06) ||
        (c.count >= tickMedianArea * 1.6 && (c.fill < 0.5 || centroidOffset >= 0.05)));
    if ((aspect < 1.8 && !chevronSized) || c.fill >= 0.7) continue;
    // Skewed thin V-strokes (obtuse octagon/polygon chevrons) have tiny fill
    // and strong centroid shift toward their apex; dense data grids can leave
    // the white notch closer than 0.5 * compMinDim to the box midpoint.
    if (c.fill < 0.25 && aspect >= 1.8 && centroidOffset >= 0.12) {
      chevrons.push(c);
      continue;
    }
    const dx = roughCx0 - midX;
    const dy = roughCy0 - midY;
    const len = Math.hypot(dx, dy) || 1;
    const compMinDim = Math.min(bw, bh);
    for (const factor of [0.15, 0.3, 0.5, 0.85, 1.2]) {
      const px = Math.round(midX + (dx / len) * compMinDim * factor);
      const py = Math.round(midY + (dy / len) * compMinDim * factor);
      if (px < 0 || py < 0 || px >= width || py >= height) continue;
      if (sampleContourLuma(px, py) >= darkThreshold) {
        chevrons.push(c);
        break;
      }
    }
  }
  if (chevrons.length < 3) return { ok: false, reason: 'no vertex viewfinders' };

  let darkMinX = width, darkMaxX = -1, darkMinY = height, darkMaxY = -1;
  for (const c of chevrons) {
    if (c.bx0 < darkMinX) darkMinX = c.bx0;
    if (c.bx1 > darkMaxX) darkMaxX = c.bx1;
    if (c.by0 < darkMinY) darkMinY = c.by0;
    if (c.by1 > darkMaxY) darkMaxY = c.by1;
  }
  const bboxCx = (darkMinX + darkMaxX) / 2;
  const bboxCy = (darkMinY + darkMaxY) / 2;
  const outerTipOfBox = (c: Comp, refX: number, refY: number): [number, number] => {
    const ux = c.cx - refX;
    const uy = c.cy - refY;
    const len = Math.hypot(ux, uy) || 1;
    const dx = ux / len;
    const dy = uy / len;
    let tipX = c.cx;
    let tipY = c.cy;
    let bestD = -Infinity;
    const x0 = Math.max(0, Math.floor(c.bx0 / effectiveStep));
    const x1 = Math.min(cw - 1, Math.floor(c.bx1 / effectiveStep));
    const y0 = Math.max(0, Math.floor(c.by0 / effectiveStep));
    const y1 = Math.min(ch - 1, Math.floor(c.by1 / effectiveStep));
    for (let cy = y0; cy <= y1; cy++) {
      const rowOff = cy * cw;
      const fy = cy * effectiveStep + halfStep;
      for (let cx = x0; cx <= x1; cx++) {
        if (lumaValues[rowOff + cx] >= darkThreshold) continue;
        const fx = cx * effectiveStep + halfStep;
        const d = (fx - refX) * dx + (fy - refY) * dy;
        if (d > bestD) {
          bestD = d;
          tipX = fx;
          tipY = fy;
        }
      }
    }
    return [tipX, tipY];
  };

  // Vertex chevrons are thin V strokes. Their bounding-box fill rises when the
  // V is flat, which happens to depend on orientation, so a flat (wide) box also
  // counts as thin. The flattest vertices of many-sided fields (10–12 sides)
  // sit near fill 0.6 while still passing the notch-light test above, so the
  // plain bound has to include them or the hull loses a vertex and the centre
  // shifts by a cell. Dense data blobs and timing bars fail both tests.
  const thinChevrons = chevrons.filter((c) => {
    const w = c.bx1 - c.bx0 + 1;
    const h = c.by1 - c.by0 + 1;
    const aspect = Math.max(w, h) / Math.max(1, Math.min(w, h));
    const cOff =
      Math.hypot(c.cx - (c.bx0 + c.bx1) / 2, c.cy - (c.by0 + c.by1) / 2) /
      Math.max(1, Math.min(w, h));
    // Square 90° L-brackets sit near fill 0.70 with an empty white notch centre
    // and skewed centroid, unlike centrosymmetric dual-channel pip cells.
    const emptyCenter =
      cOff >= 0.04 &&
      sampleContourLuma(Math.round((c.bx0 + c.bx1) / 2), Math.round((c.by0 + c.by1) / 2)) >=
        darkThreshold;
    return (emptyCenter && c.fill < 0.76) || c.fill < 0.62 || (aspect > 2 && c.fill < 0.82);
  });
  const pool = thinChevrons.length >= 3 ? thinChevrons : chevrons;
  const trustThin = thinChevrons.length >= 3;
  const roughCx = bboxCx;
  const roughCy = bboxCy;
  const verifiedChevrons: { x: number; y: number; comp: Comp }[] = [];

  for (const c of pool) {
    const span = Math.max(c.bx1 - c.bx0 + 1, c.by1 - c.by0 + 1);
    let hasChroma = trustThin;
    for (let dy = -span; dy <= span && !hasChroma; dy += 4) {
      const sy = Math.round(c.cy) + dy;
      if (sy < 0 || sy >= height) continue;
      for (let dx = -span; dx <= span; dx += 4) {
        const sx = Math.round(c.cx) + dx;
        if (sx < 0 || sx >= width) continue;
        const p = (sy * width + sx) * 4;
        if (Math.max(rgba[p], rgba[p + 1], rgba[p + 2]) - Math.min(rgba[p], rgba[p + 1], rgba[p + 2]) >= 40) {
          hasChroma = true;
          break;
        }
      }
    }
    if (!hasChroma) continue;

    // Outer tip = pixel in component bounding box farthest from rough center
    const [tipX, tipY] = outerTipOfBox(c, roughCx, roughCy);
    verifiedChevrons.push({ x: tipX, y: tipY, comp: c });
  }

  // Real vertex viewfinders sit on the convex outline; inner data blobs do not.
  let outerChevrons = convexHullPoints(verifiedChevrons);
  // A blob tip can fall just outside a hull edge near its midpoint while
  // sitting far inside the vertex ring; drop hull points well inside the
  // median ring radius so they cannot shift the centre or the side count.
  if (outerChevrons.length > 3) {
    const radii = outerChevrons.map((v) => Math.hypot(v.x - roughCx, v.y - roughCy));
    const medianRadius = median(radii);
    const ringChevrons = outerChevrons.filter((_, i) => radii[i] >= medianRadius * 0.65);
    if (ringChevrons.length >= 3) outerChevrons = ringChevrons;
  }
  // True vertices are roughly evenly spaced in angle; a false point between
  // two of them splits one gap into two small ones. Drop the pair member
  // whose radius deviates most from the ring median until gaps regularize.
  while (outerChevrons.length > 3) {
    const pts = outerChevrons
      .map((v) => ({
        v,
        ang: Math.atan2(v.y - roughCy, v.x - roughCx),
        r: Math.hypot(v.x - roughCx, v.y - roughCy),
      }))
      .sort((a, b) => a.ang - b.ang);
    const gaps = pts.map((p, i) => {
      let g = pts[(i + 1) % pts.length].ang - p.ang;
      if (g < 0) g += Math.PI * 2;
      return g;
    });
    let minIdx = 0;
    for (let i = 1; i < gaps.length; i++) if (gaps[i] < gaps[minIdx]) minIdx = i;
    if (gaps[minIdx] >= median(gaps) * 0.55) break;
    const a = pts[minIdx];
    const b = pts[(minIdx + 1) % pts.length];
    const medR = median(pts.map((p) => p.r));
    const drop = Math.abs(a.r - medR) >= Math.abs(b.r - medR) ? a.v : b.v;
    outerChevrons = outerChevrons.filter((v) => v !== drop);
  }
  if (outerChevrons.length < 3 || outerChevrons.length > 12) {
    return {
      ok: false,
      reason: `no verified vertex viewfinders (chevrons=${chevrons.length}, verified=${outerChevrons.length})`,
    };
  }

  // Curved-arc ring detector for circle fields: when 12 circular arcs and
  // timing ticks share one constant-radius ring, separate them directly by
  // arc length instead of relying on V-notch convex-hull heuristics.
  {
    const allMarks: Comp[] = [];
    const seenMark = new Set<Comp>();
    for (const m of vCandidates) {
      if (!seenMark.has(m)) {
        seenMark.add(m);
        allMarks.push(m);
      }
    }
    for (const m of ticks) {
      if (!seenMark.has(m)) {
        seenMark.add(m);
        allMarks.push(m);
      }
    }
    if (allMarks.length >= 16) {
      const rx0 = Math.max(1, (candMaxX - candMinX) / 2);
      const ry0 = Math.max(1, (candMaxY - candMinY) / 2);
      let cxEst = roughCx0;
      let cyEst = roughCy0;
      let ringMarks: Comp[] = [];
      for (const band of [0.88, 0.82]) {
        cxEst = roughCx0;
        cyEst = roughCy0;
        ringMarks = [];
        for (let iter = 0; iter < 3; iter++) {
          const radii = allMarks.map((m) =>
            Math.hypot((m.cx - cxEst) / rx0, (m.cy - cyEst) / ry0),
          );
          const maxR = Math.max(...radii);
          ringMarks = allMarks.filter((_, i) => radii[i] >= maxR * band);
          if (ringMarks.length < 16) break;
          cxEst = ringMarks.reduce((s, m) => s + m.cx, 0) / ringMarks.length;
          cyEst = ringMarks.reduce((s, m) => s + m.cy, 0) / ringMarks.length;
        }
        if (ringMarks.length >= 16) break;
      }
      if (ringMarks.length >= 16) {
        const lengths = ringMarks.map((m) =>
          Math.hypot(m.bx1 - m.bx0 + 1, m.by1 - m.by0 + 1),
        );
        // Accept thin diagonal arcs (fill < 0.42) and flat cardinal arcs
        // (high aspect ratio) while rejecting bulky dark data blobs near the ring.
        let arcCandidates = ringMarks.filter((m) => {
          const bw = m.bx1 - m.bx0 + 1;
          const bh = m.by1 - m.by0 + 1;
          const aspect = Math.max(bw, bh) / Math.max(1, Math.min(bw, bh));
          // Cardinal circle arcs can dip to aspect ~2.09 with thin stroke fill (~0.48);
          // bulky 2x1 perimeter data blobs stay >= 0.56 fill and are rejected.
          return (
            m.fill < 0.42 ||
            (aspect >= 2.2 && m.fill < 0.75) ||
            (aspect >= 1.9 && m.fill < 0.56)
          );
        });
        // Real circle arcs share uniform stroke area; drop bulky data blobs when >12 remain.
        if (arcCandidates.length > 12) {
          const medArcArea = median(arcCandidates.map((m) => m.count));
          const uniformArcs = arcCandidates.filter((m) => m.count <= medArcArea * 1.35);
          if (uniformArcs.length >= 12) arcCandidates = uniformArcs;
        }
        const arcLengths = arcCandidates.map((m) =>
          Math.hypot(m.bx1 - m.bx0 + 1, m.by1 - m.by0 + 1),
        );
        const maxArcLen = arcLengths.length > 0 ? Math.max(...arcLengths) : Math.max(...lengths);
        const ringArcs = arcCandidates.filter((_m, i) => arcLengths[i] >= maxArcLen * 0.78);
        const ringTicks = ringMarks.filter((m, i) => lengths[i] < maxArcLen * 0.74 && !ringArcs.includes(m));
        if (ringArcs.length === 12 && ringTicks.length >= 4) {
          const cCx = ringArcs.reduce((s, a) => s + a.cx, 0) / ringArcs.length;
          const cCy = ringArcs.reduce((s, a) => s + a.cy, 0) / ringArcs.length;
          const arcAngles = ringArcs
            .map((a) => Math.atan2((a.cy - cCy) / ry0, (a.cx - cCx) / rx0))
            .sort((a, b) => a - b);
          const arcGaps = arcAngles.map((a, i) => {
            const next = i === arcAngles.length - 1 ? arcAngles[0] + Math.PI * 2 : arcAngles[i + 1];
            return next - a;
          });
          const medGap = median(arcGaps);
          const evenlySpaced = arcGaps.every((g) => g >= medGap * 0.65 && g <= medGap * 1.35);
          if (evenlySpaced) {
            // Fit axis-aligned ellipse a*dx^2 + b*dy^2 = 1 via 2x2 least squares so
            // non-uniform arc spacing on wide grids (e.g. triangle) stays exact.
            let sxx = 0;
            let sxy = 0;
            let syy = 0;
            let sx = 0;
            let sy = 0;
            for (const a of ringArcs) {
              const x2 = (a.cx - cCx) * (a.cx - cCx);
              const y2 = (a.cy - cCy) * (a.cy - cCy);
              sxx += x2 * x2;
              sxy += x2 * y2;
              syy += y2 * y2;
              sx += x2;
              sy += y2;
            }
            const det = sxx * syy - sxy * sxy;
            const ea = det > 1e-6 ? (sx * syy - sy * sxy) / det : 0;
            const eb = det > 1e-6 ? (sxx * sy - sxy * sx) / det : 0;
            const cRx = Math.max(
              1,
              ea > 0 ? 1 / Math.sqrt(ea) : Math.max(...ringArcs.map((a) => Math.abs(a.cx - cCx))),
            );
            const cRy = Math.max(
              1,
              eb > 0 ? 1 / Math.sqrt(eb) : Math.max(...ringArcs.map((a) => Math.abs(a.cy - cCy))),
            );
            // Exclude interior dark data cells (e.g. 2-colour dot/cross circles)
            // using the ellipse already fitted from the 12 outer corner arcs.
            const rawTickRadii = ringTicks.map((t) =>
              Math.hypot((t.cx - cCx) / cRx, (t.cy - cCy) / cRy),
            );
            const outerRingTicks = ringTicks.filter(
              (_, i) => rawTickRadii[i] >= 0.95 && rawTickRadii[i] <= 1.05,
            );
            const radiusFilteredTicks = outerRingTicks.length >= 4 ? outerRingTicks : ringTicks;
            // Filter by area consistency first so larger perimeter data cells
            // cannot skew the ring radius, tick thickness, or MAD estimate.
            const rawTickArea = median(radiusFilteredTicks.map((t) => t.count));
            const areaMatchedTicks = radiusFilteredTicks.filter(
              (t) => t.count >= rawTickArea * 0.45 && t.count <= rawTickArea * 1.45,
            );
            const tickPool = areaMatchedTicks.length >= 4 ? areaMatchedTicks : radiusFilteredTicks;
            const tickRadii = tickPool.map((t) => Math.hypot((t.cx - cCx) / cRx, (t.cy - cCy) / cRy));
            const medTickR = median(tickRadii);
            const medTickThick = median(
              tickPool.map((t) => Math.min(t.bx1 - t.bx0 + 1, t.by1 - t.by0 + 1)),
            );
            const madR = median(tickRadii.map((r) => Math.abs(r - medTickR)));
            const radialTol = Math.max(
              (medTickThick * 0.75) / ((cRx + cRy) * 0.5),
              madR * 3,
            );
            const cleanArcTicks = tickPool.filter(
              (_, i) => Math.abs(tickRadii[i] - medTickR) <= radialTol,
            );
            if (cleanArcTicks.length >= 4) {
              const t0 = cleanArcTicks[0];
              const a0 = ringArcs[0];
              const black = sampleRef(rgba, width, height, a0.cx, a0.cy, 1);
              const dX = t0.cx - cCx;
              const dY = t0.cy - cCy;
              const dL = Math.hypot(dX, dY) || 1;
              const ux = dX / dL;
              const uy = dY / dL;
              const stepN = Math.max(4, Math.round(Math.max(t0.bx1 - t0.bx0, t0.by1 - t0.by0) * 0.8));
              const whiteCands = [
                sampleRef(rgba, width, height, t0.cx - uy * stepN, t0.cy + ux * stepN, 1),
                sampleRef(rgba, width, height, t0.cx + uy * stepN, t0.cy - ux * stepN, 1),
                sampleRef(rgba, width, height, t0.cx + ux * stepN, t0.cy + uy * stepN, 1),
                sampleRef(rgba, width, height, t0.cx - ux * stepN, t0.cy - uy * stepN, 1),
              ];
              let white = whiteCands[0];
              let bestWhiteLuma = luma(white.r, white.g, white.b);
              for (let i = 1; i < whiteCands.length; i++) {
                const wl = luma(whiteCands[i].r, whiteCands[i].g, whiteCands[i].b);
                if (wl > bestWhiteLuma) {
                  bestWhiteLuma = wl;
                  white = whiteCands[i];
                }
              }
              return {
                ok: true,
                contour: {
                  cx: cCx,
                  cy: cCy,
                  ticks: cleanArcTicks.map((t) => ({ x: t.cx, y: t.cy })),
                  vertexCount: 12,
                  cols: Math.max(4, cleanArcTicks.length),
                  white,
                  black,
                },
              };
            }
          }
        }
      }
    }
  }

  const cx = outerChevrons.reduce((s, v) => s + v.x, 0) / outerChevrons.length;
  const cy = outerChevrons.reduce((s, v) => s + v.y, 0) / outerChevrons.length;
  const rVf = outerChevrons.reduce((s, v) => s + Math.hypot(v.x - cx, v.y - cy), 0) / outerChevrons.length;
  if (rVf < 20) return { ok: false, reason: 'contour too small' };

  // Sort chevrons cyclically to form the outer polygon
  const sortedOuter = [...outerChevrons].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx),
  );

  // Ray-polygon intersection distance from (cx, cy) toward (px, py)
  const rayEdgeDist = (px: number, py: number): number => {
    const dx = px - cx;
    const dy = py - cy;
    let bestT = Infinity;
    for (let i = 0, j = sortedOuter.length - 1; i < sortedOuter.length; j = i++) {
      const ax = sortedOuter[j].x - cx;
      const ay = sortedOuter[j].y - cy;
      const bx = sortedOuter[i].x - cx;
      const by = sortedOuter[i].y - cy;
      const sx = bx - ax;
      const sy = by - ay;
      const denom = dx * sy - dy * sx;
      if (Math.abs(denom) < 1e-6) continue;
      const t = (ax * sy - ay * sx) / denom;
      const u = (ax * dy - ay * dx) / denom;
      if (t > 0 && u >= -1e-4 && u <= 1 + 1e-4 && t < bestT) {
        bestT = t;
      }
    }
    return bestT * Math.hypot(dx, dy);
  };

  // Ticks ride every edge of the field polygon, just outside it. The brackets
  // sit on their own ring farther out, so near-corner marks are not hidden and
  // only the outermost radial ring is kept here. Chevron components can also
  // pass the tick size/colour test, so drop any component already claimed as
  // a chevron — it cannot be both bracket and tick.
  const chevronSet = new Set(chevrons);
  const ringCandidates = ticks.filter((t) => !chevronSet.has(t));
  if (ringCandidates.length < 4) {
    return {
      ok: false,
      reason: `no morphed timing ticks (v=${outerChevrons.length}, ticks=${ticks.length}, ringCand=${ringCandidates.length})`,
    };
  }

  const withDist = ringCandidates.map((t) => {
    const r = Math.hypot(t.cx - cx, t.cy - cy);
    const rEdge = rayEdgeDist(t.cx, t.cy);
    return { t, r, dOut: rEdge - r, rho: rEdge > 0 && Number.isFinite(rEdge) ? r / rEdge : 0 };
  });
  // Never seed `outermost` from an item outside the hull (>1.05), otherwise
  // a single outlier tick prevents every valid ring tick from being considered.
  const inHull = withDist.filter((item) => item.rho <= 1.05);
  const outermostPool = inHull.length >= 4 ? inHull : withDist;
  let outermost = outermostPool[0];
  for (const item of outermostPool) {
    if (item.rho > outermost.rho) outermost = item;
  }
  const tickSpan = Math.max(
    4,
    outermost.t.bx1 - outermost.t.bx0 + 1,
    outermost.t.by1 - outermost.t.by0 + 1,
  );
  // The tick ring sits a uniform distance outside the field outline, but its
  // rho to the chevron hull drifts along each edge; the tick's own span bounds
  // that drift while keeping boundary cells out of the timing set.
  // Sharp polygons (v<=4: triangle, square) drift further in rho along each
  // edge at a constant normal tick offset; higher polygons (v>=5) stay tight so
  // isolated dark data cells (dot/diamond/cross/octagon) never enter the ring.
  const rhoBand = Math.max(tickSpan / rVf, outerChevrons.length <= 4 ? 0.08 : 0.035);
  let upperTicks = withDist
    .filter((item) => item.rho >= outermost.rho - rhoBand)
    .map((item) => item.t);

  // On a circle field (12 chevrons around a round inner boundary), ticks sit at constant radius r instead of constant rho
  if (outerChevrons.length === 12) {
    const maxR = Math.max(...withDist.map((item) => item.r));
    const circTicks = withDist
      .filter((item) => item.r >= maxR - tickSpan)
      .map((item) => item.t);
    if (circTicks.length > upperTicks.length) {
      upperTicks = circTicks;
    }
  }
  if (upperTicks.length < 4) {
    return {
      ok: false,
      reason: `no morphed timing ticks (v=${outerChevrons.length}, ringCand=${ringCandidates.length}, upperTicks=${upperTicks.length})`,
    };
  }

  const medArea = median(upperTicks.map((t) => t.count));
  const cleanTicks = upperTicks.filter((t) => t.count >= medArea * 0.45 && t.count <= medArea * 2.1);
  if (cleanTicks.length < 4) {
    return {
      ok: false,
      reason: `no morphed timing ticks (upperTicks=${upperTicks.length}, clean=${cleanTicks.length})`,
    };
  }

  const cols = Math.max(4, cleanTicks.length);
  const t0 = cleanTicks[0];
  const tickInk = sampleRef(rgba, width, height, t0.cx, t0.cy, 1);
  // The timing bars can be printed in a bright palette colour, so the darkest
  // cell inside the field, not the bar, has to anchor black in the sampler.
  const black = resolveBlackInk(
    rgba,
    width,
    height,
    tickInk,
    Math.max(0, Math.floor(cx - rVf * 0.8)),
    Math.max(0, Math.floor(cy - rVf * 0.8)),
    Math.min(width - 1, Math.ceil(cx + rVf * 0.8)),
    Math.min(height - 1, Math.ceil(cy + rVf * 0.8)),
  );
  const outDx = t0.cx - cx;
  const outDy = t0.cy - cy;
  const outLen = Math.hypot(outDx, outDy) || 1;
  const ux = outDx / outLen;
  const uy = outDy / outLen;
  const stepN = Math.max(t0.bx1 - t0.bx0 + 1, t0.by1 - t0.by0 + 1) * 1.1;
  // Probe tangential & normal offsets around t0 and pick the brightest reference so we never land on a chevron
  const whiteCands = [
    sampleRef(rgba, width, height, t0.cx - uy * stepN, t0.cy + ux * stepN, 1),
    sampleRef(rgba, width, height, t0.cx + uy * stepN, t0.cy - ux * stepN, 1),
    sampleRef(rgba, width, height, t0.cx + ux * stepN, t0.cy + uy * stepN, 1),
    sampleRef(rgba, width, height, t0.cx - ux * stepN, t0.cy - uy * stepN, 1),
  ];
  let white = whiteCands[0];
  let bestWhiteLuma = luma(white.r, white.g, white.b);
  for (let i = 1; i < whiteCands.length; i++) {
    const wl = luma(whiteCands[i].r, whiteCands[i].g, whiteCands[i].b);
    if (wl > bestWhiteLuma) {
      bestWhiteLuma = wl;
      white = whiteCands[i];
    }
  }

  return {
    ok: true,
    contour: {
      cx,
      cy,
      ticks: cleanTicks.map((t) => ({ x: t.cx, y: t.cy })),
      vertexCount: outerChevrons.length,
      cols,
      white,
      black,
    },
  };
}

export interface FramelessBarStrip {
  readonly stripTop: number;
  readonly gridX: number;
  readonly cols: number;
  readonly cellW: number;
  readonly bottom: number;
  readonly white: RgbRef;
  readonly black: RgbRef;
  /** Lattice edges recovered from a timing ring on the finder centre line. */
  readonly ringGridX: number;
  readonly ringGridRight: number;
}

/**
 * Estimates cell width from consecutive timing-bar start positions.
 * Uses the median step to reject missing or split bars, then averages the
 * total span across all inlier steps for sub-pixel accuracy on dense grids
 * (128+ columns) where integer median rounding drifts by 1-2 columns.
 */
export function estimateCellWidthFromBarStarts(starts: readonly number[]): number {
  if (starts.length < 2) return 0;
  const diffs: number[] = [];
  for (let i = 1; i < starts.length; i++) diffs.push(starts[i] - starts[i - 1]);
  const inner = diffs.length >= 4 ? diffs.slice(1, -1) : diffs;
  const roughStep = median(inner);
  if (!(roughStep > 0)) return 0;
  const tolerance = Math.max(2, roughStep * 0.06);
  let span = 0;
  let count = 0;
  for (const diff of inner) {
    if (Math.abs(diff - roughStep) <= tolerance) {
      span += diff;
      count++;
    }
  }
  return (count > 0 ? span / count : roughStep) / 2;
}

export function locateFramelessBarStrip(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  insetCells?: number,
): { ok: true; strip: FramelessBarStrip } | { ok: false; reason: string } {
  if (activeFrameCache?.rgba === rgba && activeFrameCache.stripInset === (insetCells ?? 0)) {
    return (activeFrameCache.strip ??= locateFramelessBarStripUncached(rgba, width, height, insetCells));
  }
  return locateFramelessBarStripUncached(rgba, width, height, insetCells);
}

function locateFramelessBarStripUncached(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  insetCells?: number,
): { ok: true; strip: FramelessBarStrip } | { ok: false; reason: string } {
  const { data: lumaValues, min: minLuma, max: maxLuma } = getOrComputeFullLuma(rgba, width, height);
  if (maxLuma - minLuma < 40) return { ok: false, reason: 'no contrast' };
  const darkThreshold = (minLuma + maxLuma) / 2;

  let stripTop = -1;
  let runs: { start: number; end: number }[] = [];
  let cellW = 0;
  for (let y = 0; y < height - 1; y++) {
    const allRuns = blackRuns(lumaValues, width, y, 0, width, darkThreshold);
    if (allRuns.length < 4) continue;
    const bestSlice = timingBarSlice(allRuns);
    if (bestSlice.length < 4) continue;
    const belowAll = blackRuns(lumaValues, width, y + 1, 0, width, darkThreshold);
    const belowInSpan = belowAll.filter(
      (r) => r.start >= bestSlice[0].start - 2 && r.end <= bestSlice[bestSlice.length - 1].end + 2,
    );
    if (belowInSpan.length !== bestSlice.length) continue;
    stripTop = y;
    runs = bestSlice;
    const starts = bestSlice.map((run) => run.start);
    cellW = estimateCellWidthFromBarStarts(starts);
    break;
  }
  if (stripTop < 0) return { ok: false, reason: 'no calibration strip' };

  // A ring that shares its line with the corner finders is centred between
  // long arms rather than spanning every other lattice column. Recover the
  // lattice edges from whichever arms are in frame.
  let ringGridX = -1;
  let ringGridRight = -1;
  if (insetCells && insetCells > 0) {
    const bandY = Math.min(height - 1, stripTop + Math.max(1, Math.round(cellW * 0.25)));
    const band = blackRuns(lumaValues, width, bandY, 0, width, darkThreshold);
    // On a dark page the page itself is one wide dark run that touches the
    // frame edge; drop it so the corner arms stay at the ends of the list.
    const arms = band.filter((run) => {
      const runW = run.end - run.start + 1;
      const touchesEdge = run.start === 0 || run.end === width - 1;
      return !(touchesEdge && runW > cellW * 8);
    });
    if (arms.length >= 2) {
      const first = arms[0];
      const last = arms[arms.length - 1];
      const firstW = first.end - first.start + 1;
      const lastW = last.end - last.start + 1;
      const armMin = cellW * 1.5;
      const leftArm = firstW >= armMin && first.start > 0;
      const rightArm = lastW >= armMin && last.end < width - 1;
      const inset = insetCells * cellW;
      if (leftArm && rightArm) {
        ringGridX = first.start + inset;
        ringGridRight = last.end - inset;
      } else if (leftArm) {
        const centre = (runs[0].start + runs[runs.length - 1].end) / 2;
        ringGridX = first.start + inset;
        ringGridRight = 2 * centre - ringGridX;
      } else if (rightArm) {
        const centre = (runs[0].start + runs[runs.length - 1].end) / 2;
        ringGridRight = last.end - inset;
        ringGridX = 2 * centre - ringGridRight;
      }
      if (ringGridRight - ringGridX < cellW * 4) {
        ringGridX = -1;
        ringGridRight = -1;
      }
    }
  }
  const centred = ringGridX >= 0;

  const gridX = runs[0].start;
  const cols = runs.length * 2;
  const white = sampleRef(rgba, width, height, runs[0].end + cellW / 2, stripTop + 2, 1);
  const black = sampleRef(rgba, width, height, runs[0].start + cellW / 2, stripTop + 2, 1);

  // Centred rings need their own band skipped: scan inside the dash span and
  // stop at the bottom ring's quiet gap instead of folding it into the lattice.
  const x0 = centred ? runs[0].start : gridX;
  const x1 = centred
    ? Math.min(width, runs[runs.length - 1].end + 1)
    : Math.min(width, Math.round(gridX + (cols + 0.5) * cellW));
  // Stop at the quiet zone under the lattice. Scanning up from the last photo
  // row finds the page background instead, which is not the symbol's white.
  const quietGap = Math.max(3, Math.round(cellW * 1.1));
  const ringGap = Math.max(2, Math.round(cellW * 0.6));
  const scanTop = centred ? stripTop + Math.ceil(cellW * 0.6) : Math.max(0, stripTop);
  let bottom = -1;
  let blank = 0;
  for (let y = scanTop; y < height; y++) {
    let hits = 0;
    for (let x = x0; x < x1; x += 2) {
      const idx = (y * width + x) * 4;
      const dr = rgba[idx] - white.r;
      const dg = rgba[idx + 1] - white.g;
      const db = rgba[idx + 2] - white.b;
      if (dr * dr + dg * dg + db * db > 60 * 60) hits++;
    }
    if (hits >= 2) {
      if (centred && bottom >= 0 && blank > ringGap) break;
      bottom = y;
      blank = 0;
    } else if (bottom >= 0 && ++blank > quietGap) {
      break;
    }
  }
  if (bottom < 0) return { ok: false, reason: 'no lattice content' };

  return {
    ok: true,
    strip: { stripTop, gridX, cols, cellW, bottom, white, black, ringGridX, ringGridRight },
  };
}

