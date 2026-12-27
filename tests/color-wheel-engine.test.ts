import { describe, expect, it } from "vitest";
import {
  BOUND_CLEAR_DISTANCE,
  BOUND_RADIUS_FRAC,
  SHADE_ZONE_RADIUS,
  TINT_ZONE_RADIUS,
  analyseConflicts,
  boundOverlapPercent,
  boundWarningLevel,
  colourAtDiscPoint,
  discPoint,
  initialKnobPositions,
  knobDistance,
  knobPositionForColour,
  magnifierPosition,
  minPairwiseDeltaE,
  overlapLensPath,
  pairwiseDeltaE,
  placeKnobLabels,
  wrapHue,
  type KnobPosition,
  type MovementMode,
} from "@/features/studio/color-wheel-core";
import {
  constrainColourMove,
  constrainKnobMove,
  normalizeHexInput,
  optimisePaletteSeparation,
  resolvePressMove,
  resolvePressPosition,
} from "@/features/studio/color-wheel-optimise";
import { deltaE00, hexToHsv, hsvToHex } from "@/features/studio/colour-math";
import { paletteFor, PALETTE_PRESETS } from "@/features/studio/cosmac";

const COUNTS = [2, 4, 8, 16] as const;
const HEX = /^#[0-9A-F]{6}$/;

function displayed(palette: readonly string[]): KnobPosition[] {
  const hints = initialKnobPositions(palette);
  return palette.map((colour, index) => knobPositionForColour(colour, hints[index]));
}

function bruteForceConflicts(
  positions: readonly KnobPosition[],
): { a: number; b: number; level: "touch" | "overlap" }[] {
  const result: { a: number; b: number; level: "touch" | "overlap" }[] = [];
  for (let a = 0; a < positions.length; a++) {
    for (let b = a + 1; b < positions.length; b++) {
      const level = boundWarningLevel(
        BOUND_RADIUS_FRAC,
        BOUND_RADIUS_FRAC,
        knobDistance(positions[a], positions[b]),
      );
      if (level !== "none") result.push({ a, b, level });
    }
  }
  return result;
}

describe("palette acceptance across every supported size", () => {
  it.each(COUNTS)("identical colours: every coincident pair is a critical conflict (%i)", (count) => {
    const palette = Array.from({ length: count }, () => "#FF0000");
    const positions = displayed(palette);
    const conflicts = analyseConflicts(positions, palette);
    expect(conflicts).toHaveLength((count * (count - 1)) / 2);
    expect(conflicts.every((pair) => pair.severity === "critical")).toBe(true);
    expect(conflicts.every((pair) => pair.overlapPercent === 100)).toBe(true);
    expect(conflicts.every((pair) => pair.deltaE === 0)).toBe(true);
    expect(minPairwiseDeltaE(palette)).toBe(0);
    expect(pairwiseDeltaE(palette)).toHaveLength(count);
  });

  it.each(COUNTS)("clustered colours: every close pair conflicts and lenses stay finite (%i)", (count) => {
    const palette = Array.from({ length: count }, (_, index) =>
      hsvToHex(20 + (index * 8) / (count - 1), 1, 1),
    );
    const positions = displayed(palette);
    const conflicts = analyseConflicts(positions, palette);
    expect(conflicts).toHaveLength((count * (count - 1)) / 2);
    for (const pair of conflicts) {
      const distance = knobDistance(positions[pair.a], positions[pair.b]);
      expect(pair.severity).toBe(distance < BOUND_RADIUS_FRAC ? "critical" : "warning");
      expect(pair.overlapPercent).toBeGreaterThan(0);
      expect(Number.isFinite(pair.deltaE)).toBe(true);
      const path = overlapLensPath(positions[pair.a], positions[pair.b]);
      expect(path).toMatch(/^M /);
      expect(path).not.toMatch(/NaN|Infinity/);
    }
    const points = positions.map(discPoint);
    const labels = placeKnobLabels(points);
    expect(labels).toHaveLength(count);
    for (let index = 0; index < labels.length; index++) {
      const label = labels[index];
      expect(Math.abs(label.x)).toBeLessThanOrEqual(0.97 - 0.043 + 1e-6);
      expect(Math.abs(label.y)).toBeLessThanOrEqual(0.97 - 0.039 + 1e-6);
      for (const point of points) {
        expect(Math.hypot(label.x - point.x, label.y - point.y)).toBeGreaterThanOrEqual(
          0.028 - 1e-6,
        );
      }
    }
  });

  it.each(COUNTS)("boundary-edge knobs: rim and near-rim pairs classify consistently (%i)", (count) => {
    const positions: KnobPosition[] = Array.from({ length: count }, (_, index) => ({
      hue: index * (6 / Math.max(1, count - 1)),
      radiusFrac: 0.9 + (index % 2) * 0.1,
    }));
    const palette = positions.map((position) =>
      colourAtDiscPoint(position.hue, position.radiusFrac),
    );
    expect(palette.every((colour) => HEX.test(colour))).toBe(true);
    const conflicts = analyseConflicts(positions, palette);
    const expected = bruteForceConflicts(positions);
    expect(conflicts).toHaveLength(expected.length);
    expect(conflicts.length).toBeGreaterThan(0);
    for (const pair of conflicts) {
      const distance = knobDistance(positions[pair.a], positions[pair.b]);
      expect(pair.level).toBe(
        boundWarningLevel(BOUND_RADIUS_FRAC, BOUND_RADIUS_FRAC, distance),
      );
      expect(pair.overlapPercent).toBeCloseTo(
        boundOverlapPercent(distance),
        8,
      );
      expect(pair.severity).toBe(distance < BOUND_RADIUS_FRAC ? "critical" : "warning");
      const path = overlapLensPath(positions[pair.a], positions[pair.b]);
      if (distance < BOUND_CLEAR_DISTANCE - 1e-9) {
        expect(path).not.toBeNull();
        expect(path).not.toMatch(/NaN|Infinity/);
      } else {
        expect(path).toBeNull();
      }
    }
    for (const position of positions) {
      expect(position.radiusFrac).toBeGreaterThanOrEqual(0);
      expect(position.radiusFrac).toBeLessThanOrEqual(1);
    }
  });

  it.each(COUNTS)("greyscale swatches: displayed radii and conflict counts are exact (%i)", (count) => {
    const levels = Array.from({ length: count }, (_, index) =>
      Math.round((index * 255) / Math.max(1, count - 1)),
    );
    const palette = levels.map(
      (level) => `#${level.toString(16).padStart(2, "0").repeat(3)}`.toUpperCase(),
    );
    const positions = displayed(palette);
    expect(positions).toHaveLength(count);
    for (let index = 0; index < count; index++) {
      const value = levels[index] / 255;
      const expectedRadius =
        value < 0.05
          ? 0.97
          : Math.max(0, 1 - value);
      expect(positions[index].radiusFrac).toBeCloseTo(expectedRadius, 5);
      expect(positions[index].radiusFrac).toBeGreaterThanOrEqual(0);
      expect(positions[index].radiusFrac).toBeLessThanOrEqual(1);
    }
    const conflicts = analyseConflicts(positions, palette);
    const expected = bruteForceConflicts(positions);
    expect(conflicts.map((pair) => `${pair.a}-${pair.b}`).sort()).toEqual(
      expected.map((pair) => `${pair.a}-${pair.b}`).sort(),
    );
    expect(pairwiseDeltaE(palette)[0][1]).toBeCloseTo(deltaE00(palette[0], palette[1]), 8);
  });

  it.each(COUNTS)("all-white palettes stack at the centre as critical overlaps (%i)", (count) => {
    const palette = Array.from({ length: count }, () => "#FFFFFF");
    const positions = displayed(palette);
    expect(positions.every((position) => position.radiusFrac === 0)).toBe(true);
    const conflicts = analyseConflicts(positions, palette);
    expect(conflicts).toHaveLength((count * (count - 1)) / 2);
    expect(conflicts.every((pair) => pair.severity === "critical")).toBe(true);
  });

  it.each(COUNTS)("all-black palettes spread by fallback angle and report zero ΔE (%i)", (count) => {
    const palette = Array.from({ length: count }, () => "#000000");
    const positions = displayed(palette);
    expect(positions.every((position) => position.radiusFrac === 0.97)).toBe(true);
    expect(minPairwiseDeltaE(palette)).toBe(0);
    const conflicts = analyseConflicts(positions, palette);
    expect(conflicts).toHaveLength(bruteForceConflicts(positions).length);
  });

  it("keeps preset palettes valid for every size", () => {
    for (const colours of COUNTS) {
      const palette = paletteFor({ colours, palettePreset: "classic" });
      expect(palette).toHaveLength(colours);
      expect(palette.every((colour) => HEX.test(colour))).toBe(true);
      const positions = displayed(palette);
      expect(positions).toHaveLength(colours);
      expect(positions.every((p) => p.radiusFrac >= 0 && p.radiusFrac <= 1)).toBe(true);
      const conflicts = analyseConflicts(positions, palette);
      expect(conflicts).toEqual(
        [...conflicts].sort((first, second) => {
          const firstRank = first.severity === "critical" ? 0 : 1;
          const secondRank = second.severity === "critical" ? 0 : 1;
          return (
            firstRank - secondRank ||
            second.overlapPercent - first.overlapPercent ||
            first.deltaE - second.deltaE ||
            first.a - second.a
          );
        }),
      );
    }
  });
});

describe("conflicts, lenses and bounds", () => {
  it("maps touch to warning and overlap to critical with consistent percentages", () => {
    const red = { hue: 0, radiusFrac: 0.8 };
    const touching = analyseConflicts([red, { hue: 0, radiusFrac: 0.92 }], ["#FF0000", "#CC0000"]);
    expect(touching).toHaveLength(1);
    expect(touching[0].level).toBe("touch");
    expect(touching[0].severity).toBe("warning");
    expect(touching[0].overlapPercent).toBeCloseTo(25, 2);
    expect(overlapLensPath(red, { hue: 0, radiusFrac: 0.92 })).not.toBeNull();
    expect(boundWarningLevel(0.08, 0.08, 0.16)).toBe("touch");
    expect(boundWarningLevel(0.08, 0.08, 0.08)).toBe("touch");
    expect(boundWarningLevel(0.08, 0.08, 0.079)).toBe("overlap");
    expect(overlapLensPath(red, { hue: 0, radiusFrac: 0.96 })).toBeNull();

    const overlap = analyseConflicts(
      [red, { hue: 0, radiusFrac: 0.84 }],
      ["#FF0000", "#CC0000"],
    );
    expect(overlap[0].level).toBe("overlap");
    expect(overlap[0].severity).toBe("critical");
    expect(overlap[0].overlapPercent).toBeCloseTo(75, 2);
    const lens = overlapLensPath(red, { hue: 0, radiusFrac: 0.84 });
    expect(lens).toMatch(/^M /);
    expect(lens).toMatch(/Z$/);

    const clear = analyseConflicts(
      [red, { hue: 0, radiusFrac: 0.97 }],
      ["#FF0000", "#CC0000"],
    );
    expect(clear).toHaveLength(0);
    expect(boundOverlapPercent(BOUND_CLEAR_DISTANCE)).toBeCloseTo(0, 8);
    expect(boundOverlapPercent(0)).toBe(100);
  });

  it("sorts critical pairs first, then larger overlap, then smaller ΔE", () => {
    const positions: KnobPosition[] = [
      { hue: 0, radiusFrac: 0.5 },
      { hue: 0, radiusFrac: 0.55 },
      { hue: 0, radiusFrac: 0.71 },
      { hue: 0, radiusFrac: 0.86 },
    ];
    const palette = ["#FF0000", "#FE0000", "#FD0000", "#FC0000"];
    const conflicts = analyseConflicts(positions, palette);
    expect(conflicts.length).toBeGreaterThan(1);
    for (let index = 1; index < conflicts.length; index++) {
      const previous = conflicts[index - 1];
      const current = conflicts[index];
      const previousRank = previous.severity === "critical" ? 0 : 1;
      const currentRank = current.severity === "critical" ? 0 : 1;
      expect(previousRank).toBeLessThanOrEqual(currentRank);
      if (previousRank === currentRank && previous.overlapPercent !== current.overlapPercent) {
        expect(previous.overlapPercent).toBeGreaterThanOrEqual(current.overlapPercent);
      }
    }
  });

  it("coincident knobs return a closed lens at their shared position", () => {
    const shared = { hue: 45, radiusFrac: 0.6 };
    const path = overlapLensPath(shared, shared);
    expect(path).not.toBeNull();
    expect(path).toMatch(/^M .* A .* A .* Z$/);
  });

  it("keeps labels clear of thumb centres and each other in a dense cluster", () => {
    const points = Array.from({ length: 16 }, (_, index) => {
      const angle = (index * 3 * Math.PI) / 180;
      return { x: Math.cos(angle) * 0.6, y: Math.sin(angle) * 0.6 };
    });
    const labels = placeKnobLabels(points);
    expect(labels).toHaveLength(points.length);
    for (let index = 0; index < labels.length; index++) {
      for (const point of points) {
        expect(Math.hypot(labels[index].x - point.x, labels[index].y - point.y)).toBeGreaterThanOrEqual(0.028 - 1e-6);
      }
      for (let other = index + 1; other < labels.length; other++) {
        const dx = Math.abs(labels[index].x - labels[other].x);
        const dy = Math.abs(labels[index].y - labels[other].y);
        expect(dx >= 0.086 || dy >= 0.078).toBe(true);
      }
    }
  });

  it("places the touch magnifier above the thumb unless clipped", () => {
    const centred = magnifierPosition({ x: 0, y: 0 }, { width: 300, height: 300 }, 104, true);
    expect(centred.top).toBeLessThan(150 - 104);
    expect(centred.left).toBeCloseTo(150 - 52);
    const nearTop = magnifierPosition({ x: 0, y: -0.9 }, { width: 300, height: 300 }, 104, true);
    expect(nearTop.top).toBeGreaterThan(15);
    expect(nearTop.top).toBeLessThanOrEqual(300 - 104 - 4);
    const mouseRight = magnifierPosition({ x: 0.9, y: 0 }, { width: 400, height: 400 }, 104, false);
    expect(mouseRight.left + 104).toBeLessThanOrEqual(400 - 4 + 1e-6);
    expect(mouseRight.top).toBeGreaterThanOrEqual(4);
  });
});

describe("movement modes", () => {
  const other: KnobPosition = { hue: 0, radiusFrac: 0.5 };
  const validNeighbour: KnobPosition = { hue: 0, radiusFrac: 0.68 };

  it("free mode accepts overlapping targets without moving anything else", () => {
    const target = { hue: 0, radiusFrac: 0.52 };
    expect(constrainKnobMove(validNeighbour, target, [other], "free")).toEqual(target);
    expect(resolvePressPosition(target, [other], "free")).toBeNull();
  });

  it("smart mode pushes only on press and clears every touching bound", () => {
    const crowded = { hue: 0, radiusFrac: 0.52 };
    expect(resolvePressPosition(validNeighbour, [other], "smart")).toBeNull();
    const resolved = resolvePressPosition(crowded, [other], "smart");
    expect(resolved).not.toBeNull();
    expect(knobDistance(resolved!, other)).toBeGreaterThanOrEqual(BOUND_CLEAR_DISTANCE - 1e-9);
    expect(resolvePressPosition(crowded, [other], "strict")).toBeNull();
  });

  it("strict mode clamps a drag that would cross another bound", () => {
    const target = { hue: 0, radiusFrac: 0.52 };
    const result = constrainKnobMove(validNeighbour, target, [other], "strict");
    expect(knobDistance(result, other)).toBeGreaterThanOrEqual(BOUND_CLEAR_DISTANCE - 1e-6);
    expect(result.radiusFrac).toBeGreaterThanOrEqual(0);
    expect(result.radiusFrac).toBeLessThanOrEqual(1);
  });

  it("strict mode slides along the bound instead of freezing", () => {
    const target = { hue: 14, radiusFrac: 0.54 };
    const result = constrainKnobMove(validNeighbour, target, [other], "strict");
    expect(knobDistance(result, other)).toBeGreaterThanOrEqual(BOUND_CLEAR_DISTANCE - 1e-6);
    const targetPoint = discPoint(target);
    const resultPoint = discPoint(result);
    expect(Math.hypot(resultPoint.x - targetPoint.x, resultPoint.y - targetPoint.y)).toBeLessThan(0.08);
    expect(knobDistance(result, validNeighbour)).toBeGreaterThan(0.01);
  });

  it("strict mode never traps a knob that starts inside an invalid region", () => {
    const invalidStart = { hue: 0, radiusFrac: 0.52 };
    const improving = { hue: 0, radiusFrac: 0.45 };
    const moved = constrainKnobMove(invalidStart, improving, [other], "strict");
    expect(knobDistance(moved, invalidStart)).toBeGreaterThan(0.001);
    const escaping = { hue: 0, radiusFrac: 0.8 };
    const escaped = constrainKnobMove(invalidStart, escaping, [other], "strict");
    expect(escaped).toEqual(escaping);
  });

  it("strict mode slides around multiple bounds in a narrow gap", () => {
    const guards: KnobPosition[] = [
      { hue: 0, radiusFrac: 0.4 },
      { hue: 0, radiusFrac: 0.8 },
    ];
    const start: KnobPosition = { hue: 15, radiusFrac: 0.6 };
    const target: KnobPosition = { hue: 0, radiusFrac: 0.55 };
    const result = constrainKnobMove(start, target, guards, "strict");
    for (const guard of guards) {
      expect(knobDistance(result, guard)).toBeGreaterThanOrEqual(BOUND_CLEAR_DISTANCE - 1e-6);
    }
    expect(Number.isFinite(result.hue)).toBe(true);
    expect(result.radiusFrac).toBeLessThanOrEqual(1);
    expect(result.hue).toBeGreaterThanOrEqual(0);
    expect(result.hue).toBeLessThan(360);
  });

  it("strict mode keeps the displayed knob clear after colour quantisation snaps its position", () => {
    const other: KnobPosition = { hue: 0, radiusFrac: 0.68 };
    const previous: KnobPosition = { hue: 0, radiusFrac: 0.68 };
    const target: KnobPosition = { hue: 0, radiusFrac: 0.5 };
    const free = constrainColourMove(previous, target, [other], "free");
    expect(free.colour).toBe(colourAtDiscPoint(target.hue, target.radiusFrac));
    const strict = constrainColourMove(previous, target, [other], "strict");
    expect(strict.colour).toMatch(HEX);
    expect(knobDistance(strict.position, other)).toBeGreaterThanOrEqual(
      BOUND_CLEAR_DISTANCE - 1e-6,
    );
    const escaping = constrainColourMove(
      { hue: 0, radiusFrac: 0.52 },
      { hue: 0, radiusFrac: 0.9 },
      [{ hue: 0, radiusFrac: 0.5 }],
      "strict",
    );
    expect(knobDistance(escaping.position, { hue: 0, radiusFrac: 0.5 })).toBeGreaterThanOrEqual(
      BOUND_CLEAR_DISTANCE - 1e-6,
    );
  });

  it("all modes wrap hue and keep radius in range", () => {
    const target = { hue: -10, radiusFrac: 1.4 };
    for (const mode of ["free", "smart", "strict"] as MovementMode[]) {
      const result = constrainKnobMove({ hue: 0, radiusFrac: 0.5 }, target, [], mode);
      expect(result.hue).toBeCloseTo(350, 5);
      expect(result.radiusFrac).toBeLessThanOrEqual(1);
      expect(result.radiusFrac).toBeGreaterThanOrEqual(0);
    }
  });
});

const PRESET_IDS = Object.keys(PALETTE_PRESETS) as (keyof typeof PALETTE_PRESETS)[];

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function displayedClear(position: KnobPosition, others: readonly KnobPosition[]): boolean {
  return others.every(
    (other) => knobDistance(position, other) >= BOUND_CLEAR_DISTANCE - 1e-9,
  );
}

function expectConsistentMove(
  result: { colour: string; hint: KnobPosition; position: KnobPosition },
  others: readonly KnobPosition[],
): void {
  expect(result.colour).toMatch(HEX);
  expect(knobPositionForColour(result.colour, result.hint)).toEqual(result.position);
  expect(
    others.every((other) => knobDistance(result.position, other) > BOUND_CLEAR_DISTANCE),
  ).toBe(true);
}

describe("displayed-position clearance", () => {
  it("strict mode clears a quantised preset drag the six-pass nudge left touching", () => {
    const palette = paletteFor({ colours: 4, palettePreset: "classic" });
    const positions = displayed(palette);
    const previous = positions[1];
    const others = positions.filter((_, index) => index !== 1);
    expect(displayedClear(previous, others)).toBe(true);
    const result = constrainColourMove(
      previous,
      { hue: 122.63876759447157, radiusFrac: 0.8492065872533883 },
      others,
      "strict",
    );
    expectConsistentMove(result, others);
  });

  it("smart press clears a snapped preset conflict instead of only its hint", () => {
    const palette = paletteFor({ colours: 8, palettePreset: "classic" });
    const positions = displayed(palette);
    const current = positions[4];
    const others = positions.filter((_, index) => index !== 4);
    const result = resolvePressMove(current, others, "smart");
    expect(result).not.toBeNull();
    expectConsistentMove(result!, others);
  });

  it("smart press moves a centre knob to a displayed point clear of a tight neighbour", () => {
    const others: KnobPosition[] = [{ hue: 180, radiusFrac: 0.15 }];
    const current: KnobPosition = { hue: 0, radiusFrac: 0 };
    const result = resolvePressMove(current, others, "smart");
    expect(result).not.toBeNull();
    expectConsistentMove(result!, others);
    expect(
      resolvePressMove(result!.position, [{ hue: 180, radiusFrac: 0.15 }], "smart"),
    ).toBeNull();
  });

  it("strict drags from clear preset placements stay displayed-clear at every size", () => {
    let checked = 0;
    for (const colours of COUNTS) {
      for (const preset of PRESET_IDS) {
        const palette = paletteFor({ colours, palettePreset: preset });
        const positions = displayed(palette);
        const random = seededRandom(colours * 100003 + preset.length * 7919);
        const drags = colours === 16 ? 8 : 4;
        for (let index = 0; index < positions.length; index++) {
          let previous = positions[index];
          const others = positions.filter((_, other) => other !== index);
          for (let step = 0; step < drags; step++) {
            const target: KnobPosition = {
              hue: random() * 360,
              radiusFrac: Math.sqrt(random()),
            };
            const wasClear = displayedClear(previous, others);
            const result = constrainColourMove(previous, target, others, "strict");
            expect(
              knobPositionForColour(result.colour, result.hint),
            ).toEqual(result.position);
            if (wasClear) {
              expect(displayedClear(result.position, others)).toBe(true);
              checked++;
            }
            previous = result.position;
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(3500);
  });

  it("smart presses resolve every crowded preset knob into displayed clearance", () => {
    let pressed = 0;
    for (const colours of COUNTS) {
      for (const preset of PRESET_IDS) {
        const palette = paletteFor({ colours, palettePreset: preset });
        const positions = displayed(palette);
        for (let index = 0; index < positions.length; index++) {
          const current = positions[index];
          const others = positions.filter((_, other) => other !== index);
          const result = resolvePressMove(current, others, "smart");
          if (others.every((other) => knobDistance(current, other) >= BOUND_CLEAR_DISTANCE + 1e-6)) {
            expect(result).toBeNull();
            continue;
          }
          expect(result).not.toBeNull();
          expectConsistentMove(result!, others);
          pressed++;
        }
      }
    }
    expect(pressed).toBeGreaterThan(200);
  });

  it("smart presses resolve arbitrary crowded fields and stacked duplicates", () => {
    const random = seededRandom(564738);
    let pressed = 0;
    for (let round = 0; round < 80; round++) {
      const count = 1 + Math.floor(random() * 15);
      const others: KnobPosition[] = Array.from({ length: count }, () => ({
        hue: random() * 360,
        radiusFrac: Math.sqrt(random()),
      }));
      const anchor = others[Math.floor(random() * count)];
      const anchorRadians = (anchor.hue * Math.PI) / 180;
      const angle = random() * Math.PI * 2;
      const offset = random() * 0.13;
      const x = Math.cos(anchorRadians) * anchor.radiusFrac + Math.cos(angle) * offset;
      const y = Math.sin(anchorRadians) * anchor.radiusFrac + Math.sin(angle) * offset;
      if (Math.hypot(x, y) > 1) continue;
      const current: KnobPosition = {
        hue: wrapHue((Math.atan2(y, x) * 180) / Math.PI),
        radiusFrac: Math.hypot(x, y),
      };
      if (displayedClear(current, others)) continue;
      const result = resolvePressMove(current, others, "smart");
      expect(result).not.toBeNull();
      expectConsistentMove(result!, others);
      pressed++;
    }
    const stacked: KnobPosition[] = Array.from({ length: 8 }, () => ({
      hue: 120,
      radiusFrac: 0.56,
    }));
    for (let index = 0; index < stacked.length; index++) {
      const others = stacked.filter((_, other) => other !== index);
      const result = resolvePressMove(stacked[index], others, "smart");
      expect(result).not.toBeNull();
      expectConsistentMove(result!, others);
    }
    expect(pressed).toBeGreaterThan(50);
  });
});

describe("separation optimiser and hex normalisation", () => {
  it("normalises 3- and 6-digit hex input", () => {
    expect(normalizeHexInput("#abc")).toBe("#AABBCC");
    expect(normalizeHexInput("00ff7f")).toBe("#00FF7F");
    expect(normalizeHexInput(" #123456 ")).toBe("#123456");
    expect(normalizeHexInput("#12")).toBeNull();
    expect(normalizeHexInput("#GGGGGG")).toBeNull();
  });

  it("improves a duplicated palette and reports before/after metrics", () => {
    const palette = ["#FF0000", "#FF0000", "#FF0000", "#FF0000"];
    const positions = displayed(palette);
    const result = optimisePaletteSeparation(palette, positions);
    expect(result.changedIndices.length).toBeGreaterThan(0);
    expect(result.palette).toHaveLength(4);
    expect(result.palette.every((colour) => HEX.test(colour))).toBe(true);
    expect(result.minDeltaEBefore).toBe(0);
    expect(result.minDeltaEAfter).toBeGreaterThan(0);
    expect(result.conflictsAfter).toBeLessThanOrEqual(result.conflictsBefore);
    expect(result.positions).toHaveLength(4);
    for (const position of result.positions) {
      expect(position.radiusFrac).toBeGreaterThanOrEqual(0);
      expect(position.radiusFrac).toBeLessThanOrEqual(1);
    }
  });

  it.each([2, 4, 8, 16] as const)("improves identical palettes of size %i and respects locks", (count) => {
    const palette = Array.from({ length: count }, () => "#FF0000");
    const positions = displayed(palette);
    const locked = new Set<number>([0]);
    const result = optimisePaletteSeparation(palette, positions, locked);
    expect(result.palette[0]).toBe("#FF0000");
    expect(result.changedIndices).not.toContain(0);
    expect(result.minDeltaEAfter).toBeGreaterThan(result.minDeltaEBefore);
    expect(result.palette.every((colour) => HEX.test(colour))).toBe(true);
  });

  it("leaves a well-separated palette untouched", () => {
    const palette = ["#000000", "#FFFFFF", "#FF0000", "#00FF00", "#0000FF", "#FFFF00"];
    const positions = displayed(palette);
    const result = optimisePaletteSeparation(palette, positions);
    expect(result.changedIndices).toEqual([]);
    expect(result.palette).toEqual(palette);
    expect(result.minDeltaEAfter).toBe(result.minDeltaEBefore);
  });

  it("keeps neutral duplicates neutral while increasing perceptual distance", () => {
    const palette = ["#000000", "#000000", "#000000", "#000000"];
    const positions = displayed(palette);
    const result = optimisePaletteSeparation(palette, positions);
    expect(result.minDeltaEAfter).toBeGreaterThan(0);
    for (const colour of result.palette) {
      expect(HEX.test(colour)).toBe(true);
      const hsv = hexToHsv(colour);
      expect(hsv.s).toBeLessThanOrEqual(0.02);
    }
  });

  it("leaves every colour alone when all slots are locked", () => {
    const palette = ["#FF0000", "#FF0000", "#FF0000", "#FF0000"];
    const positions = displayed(palette);
    const locked = new Set([0, 1, 2, 3]);
    const result = optimisePaletteSeparation(palette, positions, locked);
    expect(result.changedIndices).toEqual([]);
    expect(result.palette).toEqual(palette);
    expect(result.conflictsAfter).toBe(result.conflictsBefore);
  });

  it("stays within the tint and shade zone definitions", () => {
    expect(TINT_ZONE_RADIUS).toBeLessThan(SHADE_ZONE_RADIUS);
    expect(TINT_ZONE_RADIUS).toBe(0.34);
    expect(SHADE_ZONE_RADIUS).toBe(0.78);
    expect(colourAtDiscPoint(0, 0.56)).toBe("#FF0000");
    expect(colourAtDiscPoint(0, 0)).toBe("#FFFFFF");
    expect(colourAtDiscPoint(0, 1)).toBe("#000000");
  });
});
