import { deltaE00, hexToHsv, hsvToHex } from "./colour-math";
import { PALETTE_PRESETS, rgbDistance, type ExtensivePaletteId } from "./cosmac";
import type { LatticeColours } from "@/core/shared/lattice";

export interface KnobPosition {
  readonly hue: number;
  readonly radiusFrac: number;
}

export interface NormalizedPoint {
  readonly x: number;
  readonly y: number;
}

export type BoundWarning = "none" | "touch" | "overlap";
export type ConflictSeverity = "warning" | "critical";
export type MovementMode = "free" | "smart" | "strict";

// Zone boundaries as fractions of the disc radius: white tint inside the inner
// ring, pure hues between the rings, black shade outside the outer ring.
export const TINT_ZONE_RADIUS = 0.34;
export const SHADE_ZONE_RADIUS = 0.78;
const PURE_MID_RADIUS = (TINT_ZONE_RADIUS + SHADE_ZONE_RADIUS) / 2;
const ACHROMATIC_SATURATION = 0.08;
const BLACK_VALUE_LIFT = 0.05;

// One fixed bound for every knob: a per-colour bound changed size under a
// moving thumb and read as random.
export const BOUND_RADIUS_FRAC = 0.08;
export const BOUND_CLEAR_DISTANCE = BOUND_RADIUS_FRAC * 2;
export const CONFLICT_SEARCH_DIRECTIONS = 24;
export const CONFLICT_SEARCH_STEP = 0.01;
// Prefer moves that keep the disc radius: a radial push outward lands in the
// black shading, so orbiting the other bound keeps the knob in its colour family.
export const RADIUS_DRIFT_WEIGHT = 4;
// Float noise must not read an exact touch as clear: the threshold is a pair of
// sampled positions, not an analytical solve.
const CLEARANCE_EPSILON = 1e-6;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function wrapHue(hue: number): number {
  return ((hue % 360) + 360) % 360;
}

export function hueAtPoint(
  clientX: number,
  clientY: number,
  rect: Pick<DOMRect, "left" | "top" | "width" | "height">,
): number {
  const dx = clientX - (rect.left + rect.width / 2);
  const dy = clientY - (rect.top + rect.height / 2);
  return wrapHue((Math.atan2(dy, dx) * 180) / Math.PI);
}

/** Hue a knob sits at: its colour's hue, or an even fallback slot for greys/black/white. */
export function knobHue(colour: string, index: number, count: number): number {
  const { h, s, v } = hexToHsv(colour);
  if (s >= ACHROMATIC_SATURATION && v >= BLACK_VALUE_LIFT) return wrapHue(h);
  return count > 0 ? (index * 360) / count : 0;
}

function mixHex(a: string, b: string, t: number): string {
  const parse = (hex: string): [number, number, number] => {
    const num = Number.parseInt(hex.replace("#", "").slice(0, 6), 16);
    return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
  };
  const from = parse(a);
  const to = parse(b);
  const channel = (i: number) =>
    Math.round(from[i] + (to[i] - from[i]) * clamp(t, 0, 1))
      .toString(16)
      .padStart(2, "0");
  return `#${channel(0)}${channel(1)}${channel(2)}`.toUpperCase();
}

/**
 * Colour at a disc point: the exact colour the wheel paints there — pure hue by
 * angle, tinted toward white in the inner zone, shaded toward black in the outer
 * zone. Derived from the point alone so a knob never disagrees with the disc.
 */
export function colourAtDiscPoint(hue: number, radiusFrac: number): string {
  const rotated = hsvToHex(hue, 1, 1);
  const radius = clamp(radiusFrac, 0, 1);
  if (radius < TINT_ZONE_RADIUS) return mixHex(rotated, "#FFFFFF", 1 - radius / TINT_ZONE_RADIUS);
  if (radius > SHADE_ZONE_RADIUS) {
    return mixHex(rotated, "#000000", (radius - SHADE_ZONE_RADIUS) / (1 - SHADE_ZONE_RADIUS));
  }
  return rotated;
}

/** Radius (fraction of disc radius) a knob initially parks at for its colour. */
export function parkedRadiusFrac(colour: string): number {
  const { s, v } = hexToHsv(colour);
  if (v < BLACK_VALUE_LIFT) return 0.97;
  if (s >= 0.98) return SHADE_ZONE_RADIUS + (1 - v) * (1 - SHADE_ZONE_RADIUS);
  return Math.max(0.12, PURE_MID_RADIUS * s);
}

/** Disc radius that paints `colour`; null when any radius in the pure band shows it. */
export function radiusForColour(colour: string): number | null {
  const { h, s, v } = hexToHsv(colour);
  if (s < ACHROMATIC_SATURATION) return v < BLACK_VALUE_LIFT ? 0.97 : 1 - v;
  if (s >= 0.98 && v >= 0.98) return null;
  const tinted = TINT_ZONE_RADIUS * s;
  const shaded = SHADE_ZONE_RADIUS + (1 - v) * (1 - SHADE_ZONE_RADIUS);
  if (s < 0.98 && v < 0.98) {
    return rgbDistance(colour, colourAtDiscPoint(h, tinted)) <=
      rgbDistance(colour, colourAtDiscPoint(h, shaded))
      ? tinted
      : shaded;
  }
  return s < 0.98 ? tinted : shaded;
}

/** Position of a knob for its colour; the hint survives only in the pure band and for greys. */
export function knobPositionForColour(colour: string, hint: KnobPosition): KnobPosition {
  const { h, s, v } = hexToHsv(colour);
  const chromatic = s >= ACHROMATIC_SATURATION && v >= BLACK_VALUE_LIFT;
  const hue = chromatic ? wrapHue(h) : wrapHue(hint.hue);
  const radius = radiusForColour(colour);
  if (radius !== null) return { hue, radiusFrac: radius };
  const inPureBand = hint.radiusFrac >= TINT_ZONE_RADIUS && hint.radiusFrac <= SHADE_ZONE_RADIUS;
  return { hue, radiusFrac: inPureBand ? hint.radiusFrac : PURE_MID_RADIUS };
}

/** One-time placement for a knob; afterwards its position is user state and never re-derived from its colour. */
export function initialKnobPosition(colour: string, index: number, count: number): KnobPosition {
  return { hue: knobHue(colour, index, count), radiusFrac: parkedRadiusFrac(colour) };
}

export function initialKnobPositions(palette: readonly string[]): KnobPosition[] {
  return palette.map((colour, index) => initialKnobPosition(colour, index, palette.length));
}

export function knobDistance(a: KnobPosition, b: KnobPosition): number {
  const ax = Math.cos((a.hue * Math.PI) / 180) * a.radiusFrac;
  const ay = Math.sin((a.hue * Math.PI) / 180) * a.radiusFrac;
  const bx = Math.cos((b.hue * Math.PI) / 180) * b.radiusFrac;
  const by = Math.sin((b.hue * Math.PI) / 180) * b.radiusFrac;
  return Math.hypot(ax - bx, ay - by);
}

export function boundWarningLevel(
  radiusA: number,
  radiusB: number,
  distance: number,
): BoundWarning {
  const combined = radiusA + radiusB;
  if (distance < combined / 2) return "overlap";
  if (distance <= combined) return "touch";
  return "none";
}

export function discPoint(position: KnobPosition): NormalizedPoint {
  const radians = (position.hue * Math.PI) / 180;
  return {
    x: Math.cos(radians) * position.radiusFrac,
    y: Math.sin(radians) * position.radiusFrac,
  };
}

function discPosition(x: number, y: number): KnobPosition {
  return {
    hue: wrapHue((Math.atan2(y, x) * 180) / Math.PI),
    radiusFrac: Math.hypot(x, y),
  };
}

/**
 * Point that stops `position` touching any other bound, so pressing a crowded
 * knob pushes it just clear. Short moves that orbit the conflicting bound beat
 * radial ones, which would fade the colour toward black. When the disc has no
 * clear point it moves half way into the widest gap instead of leaving the wheel.
 */
export function resolveKnobConflict(
  position: KnobPosition,
  others: readonly KnobPosition[],
): KnobPosition | null {
  if (others.length === 0) return null;
  const clearance = (candidate: KnobPosition) =>
    Math.min(...others.map((other) => knobDistance(candidate, other)));
  const current = clearance(position);
  if (current > BOUND_CLEAR_DISTANCE + CLEARANCE_EPSILON) return null;
  const origin = discPoint(position);
  let bestClear: { position: KnobPosition; score: number } | null = null;
  let bestGap: { position: KnobPosition; clearance: number } | null = null;
  for (let direction = 0; direction < CONFLICT_SEARCH_DIRECTIONS; direction++) {
    const angle = (direction * Math.PI * 2) / CONFLICT_SEARCH_DIRECTIONS;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    for (let moved = CONFLICT_SEARCH_STEP; moved <= 1; moved += CONFLICT_SEARCH_STEP) {
      const x = origin.x + dx * moved;
      const y = origin.y + dy * moved;
      if (Math.hypot(x, y) > 1) break;
      const candidate = discPosition(x, y);
      const gap = clearance(candidate);
      if (!bestGap || gap > bestGap.clearance) bestGap = { position: candidate, clearance: gap };
      if (gap > BOUND_CLEAR_DISTANCE + CLEARANCE_EPSILON) {
        const score = moved + Math.abs(candidate.radiusFrac - position.radiusFrac) * RADIUS_DRIFT_WEIGHT;
        if (!bestClear || score < bestClear.score) bestClear = { position: candidate, score };
        break;
      }
    }
  }
  if (bestClear) return bestClear.position;
  if (!bestGap || bestGap.clearance <= current) return null;
  const target = discPoint(bestGap.position);
  return discPosition(origin.x + (target.x - origin.x) / 2, origin.y + (target.y - origin.y) / 2);
}

/** Penetration of two bound circles relative to their combined radius: 0 at touch, 100 at coincidence. */
export function boundOverlapPercent(
  distance: number,
  radiusA = BOUND_RADIUS_FRAC,
  radiusB = BOUND_RADIUS_FRAC,
): number {
  const combined = radiusA + radiusB;
  if (combined <= 0) return 0;
  return clamp((combined - distance) / combined, 0, 1) * 100;
}

export function pairwiseDeltaE(palette: readonly string[]): number[][] {
  const matrix = palette.map(() => palette.map(() => 0));
  for (let i = 0; i < palette.length; i++) {
    for (let j = i + 1; j < palette.length; j++) {
      const distance = deltaE00(palette[i], palette[j]);
      matrix[i][j] = distance;
      matrix[j][i] = distance;
    }
  }
  return matrix;
}

export function minPairwiseDeltaE(palette: readonly string[]): number {
  if (palette.length < 2) return 0;
  let minimum = Infinity;
  for (let i = 0; i < palette.length; i++) {
    for (let j = i + 1; j < palette.length; j++) {
      minimum = Math.min(minimum, deltaE00(palette[i], palette[j]));
    }
  }
  return Number.isFinite(minimum) ? minimum : 0;
}

export interface ConflictPair {
  readonly key: string;
  readonly a: number;
  readonly b: number;
  readonly level: BoundWarning;
  readonly severity: ConflictSeverity;
  readonly distance: number;
  readonly overlapPercent: number;
  readonly deltaE: number;
}

export function analyseConflicts(
  positions: readonly KnobPosition[],
  palette: readonly string[],
  deltaMatrix?: readonly (readonly number[])[],
): ConflictPair[] {
  const pairs: ConflictPair[] = [];
  const count = Math.min(positions.length, palette.length);
  for (let a = 0; a < count; a++) {
    for (let b = a + 1; b < count; b++) {
      const distance = knobDistance(positions[a], positions[b]);
      const level = boundWarningLevel(BOUND_RADIUS_FRAC, BOUND_RADIUS_FRAC, distance);
      if (level === "none") continue;
      const severity: ConflictSeverity = level === "overlap" ? "critical" : "warning";
      pairs.push({
        key: `${a}-${b}`,
        a,
        b,
        level,
        severity,
        distance,
        overlapPercent: boundOverlapPercent(distance),
        deltaE: deltaMatrix?.[a]?.[b] ?? deltaE00(palette[a], palette[b]),
      });
    }
  }
  return pairs.sort(
    (first, second) =>
      Number(second.severity === "critical") - Number(first.severity === "critical") ||
      second.overlapPercent - first.overlapPercent ||
      first.deltaE - second.deltaE ||
      first.a - second.a ||
      first.b - second.b,
  );
}

/** Intersection lens of two equal bound circles, or null when they only touch or clear. */
export function overlapLensPath(
  a: KnobPosition,
  b: KnobPosition,
  radius = BOUND_RADIUS_FRAC,
): string | null {
  const first = discPoint(a);
  const second = discPoint(b);
  const dx = second.x - first.x;
  const dy = second.y - first.y;
  const distance = Math.hypot(dx, dy);
  if (distance >= radius * 2 - 1e-9) return null;
  if (distance < 1e-9) {
    const left = first.x - radius;
    const right = first.x + radius;
    return `M ${left} ${first.y} A ${radius} ${radius} 0 1 1 ${right} ${first.y} A ${radius} ${radius} 0 1 1 ${left} ${first.y} Z`;
  }
  const midX = (first.x + second.x) / 2;
  const midY = (first.y + second.y) / 2;
  const half = distance / 2;
  const height = Math.sqrt(Math.max(0, radius * radius - half * half));
  const ux = dx / distance;
  const uy = dy / distance;
  const px = -uy;
  const py = ux;
  const p1x = midX + px * height;
  const p1y = midY + py * height;
  const p2x = midX - px * height;
  const p2y = midY - py * height;
  return `M ${p1x} ${p1y} A ${radius} ${radius} 0 0 1 ${p2x} ${p2y} A ${radius} ${radius} 0 0 1 ${p1x} ${p1y} Z`;
}

function labelScore(
  candidate: NormalizedPoint,
  index: number,
  points: readonly NormalizedPoint[],
  placed: readonly NormalizedPoint[],
  halfWidth: number,
  halfHeight: number,
  clearance: number,
): number {
  const limitX = 0.97 - halfWidth;
  const limitY = 0.97 - halfHeight;
  let score = 0;
  score += Math.max(0, Math.abs(candidate.x) - limitX) * 40;
  score += Math.max(0, Math.abs(candidate.y) - limitY) * 40;
  const labelRadius = Math.hypot(halfWidth, halfHeight);
  for (let other = 0; other < points.length; other++) {
    const gap = Math.hypot(candidate.x - points[other].x, candidate.y - points[other].y);
    const required = clearance + (other === index ? 0 : labelRadius);
    if (gap < required) score += (required - gap) ** 2 * 120;
  }
  for (const other of placed) {
    const overlapX = halfWidth * 2 + 0.012 - Math.abs(candidate.x - other.x);
    const overlapY = halfHeight * 2 + 0.012 - Math.abs(candidate.y - other.y);
    if (overlapX > 0 && overlapY > 0) score += overlapX * overlapY * 300 + 0.4;
  }
  return score;
}

/** Places numbered labels beside each thumb, avoiding thumb centres and other labels. */
export function placeKnobLabels(
  points: readonly NormalizedPoint[],
  options: { halfWidth?: number; halfHeight?: number; clearance?: number } = {},
): NormalizedPoint[] {
  const halfWidth = options.halfWidth ?? 0.043;
  const halfHeight = options.halfHeight ?? 0.039;
  const clearance = options.clearance ?? 0.028;
  const offsets: NormalizedPoint[] = [];
  for (const radius of [0.105, 0.16, 0.22]) {
    const angles = radius === 0.105 ? 8 : 12;
    for (let step = 0; step < angles; step++) {
      const angle = -Math.PI / 2 + (step * Math.PI * 2) / angles;
      offsets.push({ x: Math.cos(angle) * radius, y: Math.sin(angle) * radius });
    }
  }
  const placed: NormalizedPoint[] = [];
  for (let index = 0; index < points.length; index++) {
    let best: NormalizedPoint | null = null;
    let bestScore = Infinity;
    for (let order = 0; order < offsets.length; order++) {
      const offset = offsets[order];
      const candidate = { x: points[index].x + offset.x, y: points[index].y + offset.y };
      const score =
        labelScore(candidate, index, points, placed, halfWidth, halfHeight, clearance) +
        order * 0.0002;
      if (score < bestScore - 1e-12) {
        bestScore = score;
        best = candidate;
      }
    }
    const chosen = best ?? { ...points[index] };
    placed.push(chosen);
  }
  return placed;
}

/** Viewport-relative magnifier placement: above the thumb for touch, opposite overflow otherwise. */
export function magnifierPosition(
  point: NormalizedPoint,
  stage: { width: number; height: number },
  size: number,
  touch: boolean,
): { left: number; top: number } {
  const px = ((point.x + 1) / 2) * stage.width;
  const py = ((point.y + 1) / 2) * stage.height;
  const margin = 4;
  if (touch) {
    const gap = 34;
    let top = py - size - gap;
    if (top < margin) top = Math.min(stage.height - size - margin, py + gap);
    const left = clamp(px - size / 2, margin, Math.max(margin, stage.width - size - margin));
    return { left, top: clamp(top, margin, Math.max(margin, stage.height - size - margin)) };
  }
  const gap = 16;
  let left = px + gap;
  if (left + size > stage.width - margin) left = px - size - gap - 6;
  const top = clamp(py - size / 2, margin, Math.max(margin, stage.height - size - margin));
  return {
    left: clamp(left, margin, Math.max(margin, stage.width - size - margin)),
    top,
  };
}

const HEX_COLOUR_PATTERN = /^#[0-9a-f]{6}$/i;

function isLatticeColours(value: unknown): value is LatticeColours {
  return value === 2 || value === 4 || value === 8 || value === 16;
}

export interface WheelLabStorageState {
  readonly count: LatticeColours;
  readonly positions: readonly KnobPosition[];
  readonly palettePreset: ExtensivePaletteId;
  readonly customPalette?: readonly string[];
}

export interface ParsedWheelLabStorage {
  readonly count: LatticeColours;
  readonly positions: readonly KnobPosition[];
  readonly palettePreset?: ExtensivePaletteId;
  readonly customPalette?: readonly string[];
}

export function formatWheelLabStorage(state: WheelLabStorageState): string {
  const customPalette =
    state.customPalette && state.customPalette.length >= state.count
      ? state.customPalette.map((colour) => colour.toUpperCase())
      : undefined;
  return JSON.stringify({
    count: state.count,
    palettePreset: state.palettePreset,
    ...(customPalette ? { customPalette } : {}),
    positions: state.positions.map((position) => ({
      hue: position.hue,
      radiusFrac: position.radiusFrac,
    })),
  });
}

export function parseWheelLabStorage(raw: string | null): ParsedWheelLabStorage | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    const count = record.count;
    if (!isLatticeColours(count)) return null;
    const rawPositions = record.positions;
    if (!Array.isArray(rawPositions) || rawPositions.length !== count) return null;
    const positions: KnobPosition[] = [];
    for (const rawPosition of rawPositions) {
      if (!rawPosition || typeof rawPosition !== "object") return null;
      const { hue, radiusFrac } = rawPosition as { hue?: unknown; radiusFrac?: unknown };
      if (typeof hue !== "number" || !Number.isFinite(hue)) return null;
      if (
        typeof radiusFrac !== "number" ||
        !Number.isFinite(radiusFrac) ||
        radiusFrac < 0 ||
        radiusFrac > 1
      ) {
        return null;
      }
      positions.push({ hue: wrapHue(hue), radiusFrac });
    }
    let palettePreset: ExtensivePaletteId | undefined;
    if (record.palettePreset !== undefined) {
      const preset = record.palettePreset;
      if (
        typeof preset !== "string" ||
        !Object.prototype.hasOwnProperty.call(PALETTE_PRESETS, preset)
      ) {
        return null;
      }
      palettePreset = preset as ExtensivePaletteId;
    }
    let customPalette: string[] | undefined;
    if (record.customPalette !== undefined) {
      const rawPalette = record.customPalette;
      if (!Array.isArray(rawPalette) || rawPalette.length < count) return null;
      const colours: string[] = [];
      for (const colour of rawPalette) {
        if (typeof colour !== "string" || !HEX_COLOUR_PATTERN.test(colour)) return null;
        colours.push(colour.toUpperCase());
      }
      customPalette = colours;
    }
    return { count, positions, palettePreset, customPalette };
  } catch {
    return null;
  }
}
