import { deltaE00, hexToHsv, hsvToHex } from "./colour-math";
import {
  BOUND_CLEAR_DISTANCE,
  CONFLICT_SEARCH_DIRECTIONS,
  CONFLICT_SEARCH_STEP,
  RADIUS_DRIFT_WEIGHT,
  boundWarningLevel,
  BOUND_RADIUS_FRAC,
  colourAtDiscPoint,
  discPoint,
  initialKnobPositions,
  knobDistance,
  knobPositionForColour,
  minPairwiseDeltaE,
  wrapHue,
  type KnobPosition,
  type MovementMode,
} from "./color-wheel-core";

const STRICT_MARGIN = 1e-6;
const FALLBACK_ANGLES = 72;
const RIM_ANGLES = 144;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function strictPenalty(
  position: KnobPosition,
  others: readonly KnobPosition[],
  required: number,
): number {
  let total = 0;
  for (const other of others) {
    const gap = required - knobDistance(position, other);
    if (gap > 0) total += gap * gap;
  }
  return total;
}

function projectStrict(
  target: KnobPosition,
  others: readonly KnobPosition[],
  required: number,
): KnobPosition {
  const point = discPoint(target);
  let x = point.x;
  let y = point.y;
  for (let iteration = 0; iteration < 12; iteration++) {
    let moved = false;
    for (const other of others) {
      const centre = discPoint(other);
      let dx = x - centre.x;
      let dy = y - centre.y;
      const distance = Math.hypot(dx, dy);
      if (distance >= required - 1e-12) continue;
      if (distance < 1e-9) {
        const angle = (target.hue * Math.PI) / 180;
        dx = Math.cos(angle);
        dy = Math.sin(angle);
      } else {
        dx /= distance;
        dy /= distance;
      }
      x = centre.x + dx * required;
      y = centre.y + dy * required;
      const radius = Math.hypot(x, y);
      if (radius > 1) {
        x /= radius;
        y /= radius;
      }
      moved = true;
    }
    if (!moved) break;
  }
  return {
    hue: wrapHue((Math.atan2(y, x) * 180) / Math.PI),
    radiusFrac: Math.min(1, Math.hypot(x, y)),
  };
}

function nearestValidStrict(
  target: KnobPosition,
  others: readonly KnobPosition[],
  required: number,
): KnobPosition | null {
  const targetPoint = discPoint(target);
  const targetPenalty = (candidate: KnobPosition) => strictPenalty(candidate, others, required);
  const distanceToTarget = (candidate: KnobPosition) => {
    const point = discPoint(candidate);
    return (point.x - targetPoint.x) ** 2 + (point.y - targetPoint.y) ** 2;
  };
  const best: { position: KnobPosition; score: number }[] = [];
  let bestScore = Infinity;
  const consider = (candidate: KnobPosition) => {
    const clampRadius = Math.hypot(discPoint(candidate).x, discPoint(candidate).y);
    if (clampRadius > 1 + 1e-9) return;
    if (targetPenalty(candidate) > 1e-12) return;
    const score = distanceToTarget(candidate);
    if (best.length === 0 || score < bestScore) {
      bestScore = score;
      best[0] = { position: candidate, score };
    }
  };
  for (const other of others) {
    const centre = discPoint(other);
    for (let step = 0; step < 72; step++) {
      const angle = (step * Math.PI * 2) / 72;
      const x = centre.x + Math.cos(angle) * required;
      const y = centre.y + Math.sin(angle) * required;
      consider({
        hue: wrapHue((Math.atan2(y, x) * 180) / Math.PI),
        radiusFrac: Math.hypot(x, y),
      });
    }
  }
  for (let step = 0; step < 144; step++) {
    const angle = (step * Math.PI * 2) / 144;
    consider({
      hue: wrapHue((angle * 180) / Math.PI),
      radiusFrac: 1,
    });
  }
  return best.length > 0 ? best[0].position : null;
}

/**
 * Applies the movement mode to a drag/keyboard target. Strict clamps into the
 * nearest clear point, sliding along a conflicting bound or the rim, and never
 * locks a knob that already sits inside an invalid region.
 */
export function constrainKnobMove(
  previous: KnobPosition,
  target: KnobPosition,
  others: readonly KnobPosition[],
  mode: MovementMode,
): KnobPosition {
  if (mode !== "strict") {
    return { hue: wrapHue(target.hue), radiusFrac: clamp(target.radiusFrac, 0, 1) };
  }
  const required = BOUND_CLEAR_DISTANCE + STRICT_MARGIN;
  const clamped: KnobPosition = {
    hue: wrapHue(target.hue),
    radiusFrac: clamp(target.radiusFrac, 0, 1),
  };
  const targetPenalty = strictPenalty(clamped, others, required);
  if (targetPenalty <= 1e-12) return clamped;
  const previousPenalty = strictPenalty(previous, others, required);
  if (previousPenalty > 1e-12 && targetPenalty <= previousPenalty + 1e-12) return clamped;
  const projected = projectStrict(clamped, others, required);
  if (strictPenalty(projected, others, required) <= 1e-12) return projected;
  const valid = nearestValidStrict(clamped, others, required);
  if (valid) return valid;
  return previousPenalty > 1e-12 ? clamped : previous;
}

function countConflicts(positions: readonly KnobPosition[]): number {
  let count = 0;
  for (let a = 0; a < positions.length; a++) {
    for (let b = a + 1; b < positions.length; b++) {
      if (boundWarningLevel(BOUND_RADIUS_FRAC, BOUND_RADIUS_FRAC, knobDistance(positions[a], positions[b])) !== "none") {
        count++;
      }
    }
  }
  return count;
}

function uniqueNumbers(values: readonly number[]): number[] {
  const result: number[] = [];
  for (const value of values) {
    const rounded = Math.round(value * 1000) / 1000;
    if (rounded >= 0 && rounded <= 1 && !result.includes(rounded)) result.push(rounded);
  }
  return result;
}

function candidateColours(colour: string): string[] {
  const upper = colour.toUpperCase();
  const { h, s, v } = hexToHsv(upper);
  const candidates = new Set<string>([upper]);
  if (s < 0.08) {
    for (let step = 2; step <= 40; step++) {
      candidates.add(hsvToHex(h, 0, step * 0.025));
    }
  } else {
    const nearHues = [0, 12, -12, 26, -26];
    const wideHues = [55, -55, 110, -110, 170, -170];
    const saturations = uniqueNumbers([s, 0.92, 0.7, 0.42]);
    const values = uniqueNumbers([v, 0.9, 0.68, 0.42]);
    for (const delta of nearHues) {
      for (const saturation of saturations) {
        for (const value of values) {
          candidates.add(hsvToHex(h + delta, saturation, value));
        }
      }
    }
    const wideSat = uniqueNumbers([s, 0.85, 0.55]);
    const wideVal = uniqueNumbers([v, 0.85, 0.55]);
    for (const delta of wideHues) {
      for (const saturation of wideSat) {
        for (const value of wideVal) {
          candidates.add(hsvToHex(h + delta, saturation, value));
        }
      }
    }
  }
  return [...candidates];
}

const TARGET_DELTA = 22;
const GEOMETRY_TARGET = BOUND_CLEAR_DISTANCE + 0.012;
const GEOMETRY_SQUARE_WEIGHT = 3000;
const GEOMETRY_LINEAR_WEIGHT = 120;
const CLOSENESS_WEIGHT = 0.5;
const MINIMUM_WEIGHT = 0.8;
const CHANGE_COST = 20;
const CHANGE_DELTA_WEIGHT = 0.3;
const HUE_DRIFT_WEIGHT = 10;

function hueDistance(first: number, second: number): number {
  const delta = Math.abs(wrapHue(first) - wrapHue(second));
  return Math.min(delta, 360 - delta);
}

export interface OptimiseResult {
  readonly palette: string[];
  readonly positions: KnobPosition[];
  readonly changedIndices: number[];
  readonly minDeltaEBefore: number;
  readonly minDeltaEAfter: number;
  readonly conflictsBefore: number;
  readonly conflictsAfter: number;
}

export interface ColourMoveResult {
  readonly colour: string;
  readonly hint: KnobPosition;
  readonly position: KnobPosition;
}

interface ShownMove {
  readonly colour: string;
  readonly position: KnobPosition;
}

function shownMove(hint: KnobPosition): ShownMove {
  const colour = colourAtDiscPoint(hint.hue, hint.radiusFrac);
  return { colour, position: knobPositionForColour(colour, hint) };
}

function moveForHint(hint: KnobPosition): ColourMoveResult {
  const shown = shownMove(hint);
  return { colour: shown.colour, hint, position: shown.position };
}

function positionFromPoint(x: number, y: number): KnobPosition {
  return {
    hue: wrapHue((Math.atan2(y, x) * 180) / Math.PI),
    radiusFrac: Math.min(1, Math.hypot(x, y)),
  };
}

function nearestClearance(position: KnobPosition, others: readonly KnobPosition[]): number {
  let minimum = Infinity;
  for (const other of others) {
    const distance = knobDistance(position, other);
    if (distance < minimum) minimum = distance;
  }
  return minimum;
}

function isDisplayedClear(
  position: KnobPosition,
  others: readonly KnobPosition[],
  required: number,
): boolean {
  for (const other of others) {
    if (knobDistance(position, other) < required) return false;
  }
  return true;
}

const FALLBACK_RADII = [0.34, 0.56, 0.78, 0.9] as const;

function* fallbackHints(
  others: readonly KnobPosition[],
  required: number,
): Generator<KnobPosition> {
  for (const other of others) {
    const centre = discPoint(other);
    for (const margin of [0.001, 0.004, 0.02, 0.06]) {
      const radius = required + margin;
      for (let step = 0; step < FALLBACK_ANGLES; step++) {
        const angle = (step * Math.PI * 2) / FALLBACK_ANGLES;
        const x = centre.x + Math.cos(angle) * radius;
        const y = centre.y + Math.sin(angle) * radius;
        if (Math.hypot(x, y) <= 1) yield positionFromPoint(x, y);
      }
    }
  }
  for (let step = 0; step < RIM_ANGLES; step++) {
    yield { hue: (step * 360) / RIM_ANGLES, radiusFrac: 1 };
  }
  for (const radius of FALLBACK_RADII) {
    for (let step = 0; step < 48; step++) {
      const angle = (step * Math.PI * 2) / 48;
      yield positionFromPoint(Math.cos(angle) * radius, Math.sin(angle) * radius);
    }
  }
  yield { hue: 0, radiusFrac: 0 };
}

function projectDisplayedClear(
  targetHint: KnobPosition,
  others: readonly KnobPosition[],
  required: number,
): ColourMoveResult | null {
  let hint = targetHint;
  for (let pass = 0; pass < 16; pass++) {
    const shown = shownMove(hint);
    if (isDisplayedClear(shown.position, others, required)) {
      return { colour: shown.colour, hint, position: shown.position };
    }
    const margin = pass === 0 ? 0 : 0.0005 * pass;
    const projected = projectStrict(shown.position, others, required + margin);
    const next: KnobPosition = {
      hue: wrapHue(projected.hue),
      radiusFrac: clamp(projected.radiusFrac, 0, 1),
    };
    if (knobDistance(next, hint) < 1e-12) break;
    hint = next;
  }
  return null;
}

function nearestDisplayedClear(
  target: KnobPosition,
  others: readonly KnobPosition[],
  required: number,
): ColourMoveResult | null {
  const targetPoint = discPoint(target);
  let best: ColourMoveResult | null = null;
  let bestScore = Infinity;
  for (const hint of fallbackHints(others, required)) {
    const move = moveForHint(hint);
    if (!isDisplayedClear(move.position, others, required)) continue;
    const point = discPoint(move.position);
    const score = (point.x - targetPoint.x) ** 2 + (point.y - targetPoint.y) ** 2;
    if (score < bestScore - 1e-12) {
      best = move;
      bestScore = score;
    }
  }
  return best;
}

/** Press behaviour: only Smart pushes a crowded knob just clear before dragging. */
export function resolvePressMove(
  current: KnobPosition,
  others: readonly KnobPosition[],
  mode: MovementMode,
): ColourMoveResult | null {
  if (mode !== "smart" || others.length === 0) return null;
  const required = BOUND_CLEAR_DISTANCE + STRICT_MARGIN;
  const currentClearance = nearestClearance(current, others);
  if (currentClearance >= required) return null;
  const origin = discPoint(current);
  const best: {
    clear: { move: ColourMoveResult; score: number } | null;
    gap: { move: ColourMoveResult; clearance: number } | null;
  } = { clear: null, gap: null };
  const consider = (hint: KnobPosition): boolean => {
    const move = moveForHint(hint);
    const clearance = nearestClearance(move.position, others);
    if (clearance >= required) {
      const point = discPoint(move.position);
      const moved = Math.hypot(point.x - origin.x, point.y - origin.y);
      const score =
        moved + Math.abs(move.position.radiusFrac - current.radiusFrac) * RADIUS_DRIFT_WEIGHT;
      if (!best.clear || score < best.clear.score - 1e-12) {
        best.clear = { move, score };
      }
      return true;
    }
    if (!best.gap || clearance > best.gap.clearance + 1e-12) {
      best.gap = { move, clearance };
    }
    return false;
  };
  for (let direction = 0; direction < CONFLICT_SEARCH_DIRECTIONS; direction++) {
    const angle = (direction * Math.PI * 2) / CONFLICT_SEARCH_DIRECTIONS;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    for (let moved = CONFLICT_SEARCH_STEP; moved <= 1 + 1e-9; moved += CONFLICT_SEARCH_STEP) {
      const x = origin.x + dx * moved;
      const y = origin.y + dy * moved;
      if (Math.hypot(x, y) > 1) break;
      if (consider(positionFromPoint(x, y))) break;
    }
  }
  if (!best.clear) {
    for (const hint of fallbackHints(others, required)) consider(hint);
  }
  if (best.clear) return best.clear.move;
  if (!best.gap || best.gap.clearance <= currentClearance + 1e-9) return null;
  const gapPoint = discPoint(best.gap.move.position);
  const midpoint = positionFromPoint(
    (origin.x + gapPoint.x) / 2,
    (origin.y + gapPoint.y) / 2,
  );
  const midMove = moveForHint(midpoint);
  if (nearestClearance(midMove.position, others) > currentClearance + 1e-9) {
    return midMove;
  }
  return best.gap.move;
}

/** Position-only press resolver for callers without colour state. */
export function resolvePressPosition(
  current: KnobPosition,
  others: readonly KnobPosition[],
  mode: MovementMode,
): KnobPosition | null {
  return resolvePressMove(current, others, mode)?.position ?? null;
}

/**
 * Constrains a drag in the space the user actually sees: a strict limit is
 * checked after hex quantisation and display-position snapping, so the
 * displayed knob is clear too rather than only its geometric hint.
 */
export function constrainColourMove(
  previous: KnobPosition,
  target: KnobPosition,
  others: readonly KnobPosition[],
  mode: MovementMode,
): ColourMoveResult {
  const clampedTarget: KnobPosition = {
    hue: wrapHue(target.hue),
    radiusFrac: clamp(target.radiusFrac, 0, 1),
  };
  if (mode !== "strict" || others.length === 0) return moveForHint(clampedTarget);
  const required = BOUND_CLEAR_DISTANCE + STRICT_MARGIN;
  const targetMove = shownMove(clampedTarget);
  if (isDisplayedClear(targetMove.position, others, required)) {
    return { colour: targetMove.colour, hint: clampedTarget, position: targetMove.position };
  }
  const projected = projectDisplayedClear(clampedTarget, others, required);
  if (projected) return projected;
  const searched = nearestDisplayedClear(targetMove.position, others, required);
  if (searched) return searched;
  const previousShown = shownMove(previous);
  if (isDisplayedClear(previousShown.position, others, required)) {
    return { colour: previousShown.colour, hint: previous, position: previousShown.position };
  }
  return { colour: targetMove.colour, hint: clampedTarget, position: targetMove.position };
}

/**
 * Deterministic coordinate descent over unlocked slots: improves CIEDE2000
 * spacing and bound clearance, keeps the original hue unless separation needs
 * it, and stays inside the sRGB gamut via hsvToHex.
 */
export function optimisePaletteSeparation(
  palette: readonly string[],
  positionHints?: readonly KnobPosition[],
  lockedIndices: ReadonlySet<number> = new Set(),
  maxSweeps = 3,
): OptimiseResult {
  const original = palette.map((colour) => colour.toUpperCase());
  const hints =
    positionHints && positionHints.length === original.length
      ? positionHints.map((hint) => ({ ...hint }))
      : initialKnobPositions(original);
  const current = [...original];
  let positions = current.map((colour, index) => knobPositionForColour(colour, hints[index]));
  const beforeMin = minPairwiseDeltaE(original);
  const beforeConflicts = countConflicts(positions);
  const locked = new Set(lockedIndices);
  if (original.length < 2) {
    return {
      palette: current,
      positions,
      changedIndices: [],
      minDeltaEBefore: beforeMin,
      minDeltaEAfter: beforeMin,
      conflictsBefore: beforeConflicts,
      conflictsAfter: beforeConflicts,
    };
  }
  const originalHsv = original.map((colour) => hexToHsv(colour));
  const candidates = original.map((colour, index) =>
    locked.has(index) ? [] : candidateColours(colour),
  );
  const unlocked = original.map((_, index) => index).filter((index) => !locked.has(index));

  const evaluate = (
    candidate: string,
    index: number,
    currentPalette: readonly string[],
    currentPositions: readonly KnobPosition[],
    minOtherDelta: number,
  ): number => {
    const nextPosition = knobPositionForColour(candidate, hints[index]);
    let geometryPenalty = 0;
    for (let other = 0; other < currentPalette.length; other++) {
      if (other === index) continue;
      const distance = knobDistance(nextPosition, currentPositions[other]);
      const deficit = GEOMETRY_TARGET - distance;
      if (deficit > 0) {
        geometryPenalty +=
          deficit * deficit * GEOMETRY_SQUARE_WEIGHT + deficit * GEOMETRY_LINEAR_WEIGHT;
      }
    }
    let closeness = 0;
    let nearest = Infinity;
    for (let other = 0; other < currentPalette.length; other++) {
      if (other === index) continue;
      const distance = deltaE00(candidate, currentPalette[other]);
      if (distance < nearest) nearest = distance;
      if (distance < TARGET_DELTA) closeness += (TARGET_DELTA - distance) ** 2;
    }
    const globalMinimum = Math.min(minOtherDelta, nearest);
    const minimumPenalty =
      Number.isFinite(globalMinimum) && globalMinimum < TARGET_DELTA
        ? (TARGET_DELTA - globalMinimum) ** 2
        : 0;
    const base = original[index];
    const changeCost =
      candidate === base
        ? 0
        : CHANGE_COST + CHANGE_DELTA_WEIGHT * deltaE00(candidate, base);
    const hue = originalHsv[index];
    const neutral = hue.s < 0.08;
    const hueCost = neutral
      ? 0
      : HUE_DRIFT_WEIGHT * (hueDistance(hexToHsv(candidate).h, hue.h) / 180) ** 2;
    return (
      geometryPenalty +
      closeness * CLOSENESS_WEIGHT +
      minimumPenalty * MINIMUM_WEIGHT +
      changeCost +
      hueCost
    );
  };

  for (let sweep = 0; sweep < maxSweeps; sweep++) {
    let changedThisSweep = false;
    for (const index of unlocked) {
      let minOtherDelta = Infinity;
      for (let a = 0; a < current.length; a++) {
        if (a === index) continue;
        for (let b = a + 1; b < current.length; b++) {
          if (b === index) continue;
          minOtherDelta = Math.min(minOtherDelta, deltaE00(current[a], current[b]));
        }
      }
      let bestColour = current[index];
      let bestScore = evaluate(current[index], index, current, positions, minOtherDelta);
      for (const candidate of candidates[index]) {
        if (candidate === current[index]) continue;
        const score = evaluate(candidate, index, current, positions, minOtherDelta);
        if (score < bestScore - 1e-6) {
          bestScore = score;
          bestColour = candidate;
        }
      }
      if (bestColour !== current[index]) {
        current[index] = bestColour;
        positions[index] = knobPositionForColour(bestColour, hints[index]);
        changedThisSweep = true;
      }
    }
    if (!changedThisSweep) break;
  }

  const changedIndices = current
    .map((colour, index) => (colour === original[index] ? -1 : index))
    .filter((index) => index >= 0);
  return {
    palette: current,
    positions,
    changedIndices,
    minDeltaEBefore: beforeMin,
    minDeltaEAfter: minPairwiseDeltaE(current),
    conflictsBefore: beforeConflicts,
    conflictsAfter: countConflicts(positions),
  };
}

/** Formats 3- or 6-digit hex with an optional leading hash into canonical uppercase. */
export function normalizeHexInput(value: string): string | null {
  const clean = value.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return `#${clean
      .split("")
      .map((character) => character + character)
      .join("")
      .toUpperCase()}`;
  }
  if (/^[0-9a-fA-F]{6}$/.test(clean)) return `#${clean.toUpperCase()}`;
  return null;
}
