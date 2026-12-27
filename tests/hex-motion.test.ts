import { describe, expect, it } from "vitest";
import {
  createMotionField,
  stepMotionField,
  type MotionPointer,
  type MotionShock,
  type MotionSettings,
} from "@/utils/hexMotion";
import { hexWaveTiming, LATTICE_WAVE_DURATION } from "@/utils/themeWave";

const SETTINGS: MotionSettings = {
  cellSize: 20,
  proximity: 80,
  strength: 1,
  bounce: 0.6,
  tension: 0.4,
  returnDuration: 0.8,
  shockRadius: 160,
  shockStrength: 5,
};

const grid = (cols: number, rows: number, cell: number) => {
  const rest = new Float32Array(cols * rows * 2);
  for (let ci = 0; ci < cols; ci++) {
    for (let rj = 0; rj < rows; rj++) {
      const k = (ci * rows + rj) * 2;
      rest[k] = ci * cell;
      rest[k + 1] = rj * cell;
    }
  }
  return { field: createMotionField(cols, rows, rest), center: [(cols - 1) / 2 * cell, (rows - 1) / 2 * cell] };
};

describe("hex lattice motion", () => {
  it("pushes nearby cells in the pointer direction and springs them back to rest", () => {
    const { field } = grid(9, 9, SETTINGS.cellSize);
    const center = 4 * SETTINGS.cellSize;
    const pointer: MotionPointer = { x: center, y: center, vx: 800, vy: 0, inside: true };
    const shocks: MotionShock[] = [];
    expect(stepMotionField(field, 1 / 60, 0.016, pointer, shocks, SETTINGS)).toBe(true);
    const mid = (4 * 9 + 4) * 2;
    expect(field.offset[mid]).toBeGreaterThan(0);
    expect(field.energy[4 * 9 + 4]).toBeGreaterThan(0);
    for (let frame = 0; frame < 400; frame++) {
      stepMotionField(field, 1 / 60, 0.016 * (frame + 2), pointer, shocks, SETTINGS);
    }
    expect(field.awake).toBe(false);
    expect(Math.abs(field.offset[mid])).toBeLessThan(0.02);
  });

  it("couples motion into neighbouring cells when tension is positive", () => {
    const { field } = grid(9, 9, SETTINGS.cellSize);
    const center = 4 * SETTINGS.cellSize;
    const pointer: MotionPointer = { x: center, y: center, vx: 800, vy: 0, inside: true };
    const shocks: MotionShock[] = [];
    stepMotionField(field, 1 / 60, 0.016, pointer, shocks, { ...SETTINGS, proximity: 1 });
    const neighbor = (5 * 9 + 4) * 2;
    expect(Math.abs(field.offset[neighbor])).toBeGreaterThan(0.0001);
  });

  it("sends a click shockwave outward and clears it once the front passes", () => {
    const { field } = grid(15, 15, SETTINGS.cellSize);
    const center = 7 * SETTINGS.cellSize;
    const pointer: MotionPointer = { x: 0, y: 0, vx: 0, vy: 0, inside: false };
    const shocks: MotionShock[] = [{ x: center, y: center, start: 0 }];
    stepMotionField(field, 1 / 60, 0.1, pointer, shocks, SETTINGS);
    const near = (8 * 15 + 7) * 2;
    const far = (14 * 15 + 7) * 2;
    expect(field.offset[near]).toBeGreaterThan(0);
    expect(Math.abs(field.offset[far])).toBeLessThan(Math.abs(field.offset[near]));
    for (let frame = 0; frame < 300; frame++) {
      stepMotionField(field, 1 / 60, 0.1 + (frame + 1) / 60, pointer, shocks, SETTINGS);
    }
    expect(shocks).toHaveLength(0);
    expect(field.awake).toBe(false);
  });

  it("stays idle when the pointer is still and no shock is active", () => {
    const { field } = grid(5, 5, SETTINGS.cellSize);
    const pointer: MotionPointer = { x: 40, y: 40, vx: 0, vy: 0, inside: true };
    expect(stepMotionField(field, 1 / 60, 0.016, pointer, [], SETTINGS)).toBe(false);
    expect(field.awake).toBe(false);
  });

  it("runs a timed shock across the whole field and retires it after its duration", () => {
    const { field } = grid(15, 15, SETTINGS.cellSize);
    const center = 7 * SETTINGS.cellSize;
    const pointer: MotionPointer = { x: 0, y: 0, vx: 0, vy: 0, inside: false };
    const delayAt = (x: number, y: number) => Math.max(0, (x - center) / 1400);
    const shocks: MotionShock[] = [
      { x: center, y: center, start: 0, delayAt, band: 0.03, duration: 0.5 },
    ];
    const nearK = 8 * 15 + 7;
    const farK = 14 * 15 + 7;
    stepMotionField(field, 1 / 60, 0.01, pointer, shocks, SETTINGS);
    expect(field.wave[nearK * 4]).toBeGreaterThan(0);
    expect(field.wave[farK * 4]).toBe(0);
    stepMotionField(field, 1 / 60, 0.1, pointer, shocks, SETTINGS);
    expect(field.wave[farK * 4]).toBeGreaterThan(0);
    expect(shocks).toHaveLength(1);
    stepMotionField(field, 1 / 60, 0.51, pointer, shocks, SETTINGS);
    expect(shocks).toHaveLength(0);
  });

  it("starts the wave timing at the clicked origin and delays distant cells", () => {
    const width = 1200;
    const height = 800;
    const cell = 20;
    const centre = hexWaveTiming(width, height, cell);
    const pointerOrigin = hexWaveTiming(width, height, cell, 0, 0, 100, 80);
    expect(pointerOrigin.ci).not.toBe(centre.ci);
    expect(pointerOrigin.delayAt(100, 80)).toBe(0);
    expect(pointerOrigin.delayAt(1100, 700)).toBeGreaterThan(pointerOrigin.delayAt(200, 120));
    expect(pointerOrigin.delayAt(1100, 700)).toBeGreaterThan(centre.delayAt(1100, 700));
    expect(pointerOrigin.total).toBeLessThanOrEqual(LATTICE_WAVE_DURATION + 1e-9);
  });
});
