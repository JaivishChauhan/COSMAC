import { describe, expect, it } from "vitest";
import {
  BOUND_RADIUS_FRAC,
  boundWarningLevel,
  colourAtDiscPoint,
  hueAtPoint,
  initialKnobPosition,
  knobDistance,
  knobHue,
  knobPositionForColour,
  parkedRadiusFrac,
  resolveKnobConflict,
} from "@/features/studio/ColorWheelLab";
import { hexToHsv } from "@/features/studio/MiniColorPicker";
import { rgbDistance } from "@/features/studio/cosmac";

const RECT = { left: 0, top: 0, width: 200, height: 200 };

describe("colour wheel lab", () => {
  it("maps pointer points to hues, east = 0 and clockwise", () => {
    expect(hueAtPoint(200, 100, RECT)).toBeCloseTo(0);
    expect(hueAtPoint(100, 200, RECT)).toBeCloseTo(90);
    expect(hueAtPoint(0, 100, RECT)).toBeCloseTo(180);
    expect(hueAtPoint(100, 0, RECT)).toBeCloseTo(270);
    expect(hueAtPoint(200, 200, RECT)).toBeCloseTo(45);
  });

  it("reads the wheel's own colour at a point, so the dot matches the disc", () => {
    expect(colourAtDiscPoint(0, 0.5)).toBe("#FF0000");
    expect(colourAtDiscPoint(120, 0.5)).toBe("#00FF00");
    expect(colourAtDiscPoint(240, 0.5)).toBe("#0000FF");
  });

  it("takes saturation from the tint zone and value from the shade zone", () => {
    expect(hexToHsv(colourAtDiscPoint(120, 0.17)).s).toBeLessThan(0.6);
    expect(hexToHsv(colourAtDiscPoint(120, 0.9)).v).toBeLessThan(0.6);
  });

  it("places achromatic knobs at even fallback angles instead of stacking", () => {
    const angles = ["#000000", "#FFFFFF", "#808080", "#0000FF"].map((colour, i) =>
      knobHue(colour, i, 4),
    );
    expect(new Set(angles.map((a) => Math.round(a))).size).toBe(4);
    expect(angles[3]).toBeCloseTo(240);
  });

  it("disc points tint to white at the centre and shade to black at the rim", () => {
    expect(colourAtDiscPoint(120, 0)).toBe("#FFFFFF");
    expect(colourAtDiscPoint(120, 1)).toBe("#000000");
    const pure = colourAtDiscPoint(240, 0.56);
    expect(hexToHsv(pure).h).toBeCloseTo(240, 0);
    expect(hexToHsv(pure).s).toBeCloseTo(1, 1);
    expect(hexToHsv(pure).v).toBeCloseTo(1, 1);
    expect(colourAtDiscPoint(240, 0.17)).not.toBe(pure);
    expect(colourAtDiscPoint(240, 0.9)).not.toBe(pure);
    expect(colourAtDiscPoint(240, 0.34)).toBe(pure);
    expect(colourAtDiscPoint(240, 0.78)).toBe(pure);
  });

  it("derives the knob position from the colour, so the dot sits on its own point", () => {
    const hint = { hue: 0, radiusFrac: 0.5 };
    for (const hex of ["#E60026", "#00B84D", "#00C8E6", "#1A4DFF"]) {
      const position = knobPositionForColour(hex, hint);
      expect(
        rgbDistance(colourAtDiscPoint(position.hue, position.radiusFrac), hex),
      ).toBeLessThanOrEqual(1);
    }
    expect(knobPositionForColour("#FFFFFF", { hue: 180, radiusFrac: 0.5 })).toEqual({
      hue: 180,
      radiusFrac: 0,
    });
    expect(knobPositionForColour("#000000", { hue: 90, radiusFrac: 0.5 })).toEqual({
      hue: 90,
      radiusFrac: 0.97,
    });
  });

  it("only keeps a free radius inside the pure hue band", () => {
    expect(knobPositionForColour("#FF0000", { hue: 0, radiusFrac: 0.4 })).toEqual({
      hue: 0,
      radiusFrac: 0.4,
    });
    expect(knobPositionForColour("#FF0000", { hue: 0, radiusFrac: 0.05 })).toEqual({
      hue: 0,
      radiusFrac: 0.56,
    });
  });

  it("parks white near the centre, pure hues mid-disc and black at the rim", () => {
    expect(parkedRadiusFrac("#FFFFFF")).toBeLessThan(0.2);
    expect(parkedRadiusFrac("#FF0000")).toBeCloseTo(0.78);
    expect(parkedRadiusFrac("#000000")).toBeGreaterThan(0.9);
    expect(parkedRadiusFrac("#800000")).toBeGreaterThan(0.78);
  });

  it("only the initial placement relocates black; a rim drag is black at the dragged hue", () => {
    expect(initialKnobPosition("#000000", 1, 4)).toEqual({ hue: 90, radiusFrac: 0.97 });
    expect(colourAtDiscPoint(270, 1)).toBe("#000000");
  });

  it("draws every bound at one fixed disc fraction", () => {
    expect(BOUND_RADIUS_FRAC).toBeGreaterThan(0);
    expect(BOUND_RADIUS_FRAC).toBeLessThan(0.5);
  });

  it("leaves a knob with clear bounds where it is", () => {
    expect(
      resolveKnobConflict({ hue: 0, radiusFrac: 0.3 }, [{ hue: 180, radiusFrac: 0.7 }]),
    ).toBeNull();
  });

  it("pushes a pressed knob outside the bounds it conflicts with", () => {
    const other = { hue: 40, radiusFrac: 0.5 };
    const resolved = resolveKnobConflict({ hue: 40, radiusFrac: 0.52 }, [other]);
    expect(resolved).not.toBeNull();
    expect(knobDistance(resolved!, other)).toBeGreaterThanOrEqual(BOUND_RADIUS_FRAC * 2 - 1e-9);
    expect(resolved!.radiusFrac).toBeLessThanOrEqual(1);
  });

  it("clears every conflicting bound, not just the nearest", () => {
    const others = [
      { hue: 0, radiusFrac: 0.5 },
      { hue: 180, radiusFrac: 0.5 },
    ];
    const resolved = resolveKnobConflict({ hue: 0, radiusFrac: 0.5 }, others)!;
    for (const other of others) {
      expect(knobDistance(resolved, other)).toBeGreaterThanOrEqual(BOUND_RADIUS_FRAC * 2 - 1e-9);
    }
  });

  it("orbits a duplicate knob instead of fading it toward black", () => {
    const twin = { hue: 0, radiusFrac: 0.8 };
    const resolved = resolveKnobConflict({ ...twin }, [twin])!;
    expect(knobDistance(resolved, twin)).toBeGreaterThanOrEqual(BOUND_RADIUS_FRAC * 2 - 1e-9);
    expect(Math.abs(resolved.radiusFrac - twin.radiusFrac)).toBeLessThan(0.05);
  });

  it("peels three stacked same-colour knobs apart in two presses", () => {
    const shared = { hue: 120, radiusFrac: 0.6 };
    const first = resolveKnobConflict(shared, [shared, shared])!;
    const second = resolveKnobConflict(shared, [first, shared])!;
    const minimum = BOUND_RADIUS_FRAC * 2 - 1e-9;
    for (const pair of [
      [shared, first],
      [shared, second],
      [first, second],
    ] as const) {
      expect(knobDistance(pair[0], pair[1])).toBeGreaterThanOrEqual(minimum);
    }
    expect(resolveKnobConflict(shared, [first, second])).toBeNull();
  });

  it("moves around the rim instead of leaving the disc", () => {
    const other = { hue: 0, radiusFrac: 0.92 };
    const resolved = resolveKnobConflict({ hue: 0, radiusFrac: 1 }, [other])!;
    expect(knobDistance(resolved, other)).toBeGreaterThanOrEqual(BOUND_RADIUS_FRAC * 2 - 1e-9);
    expect(resolved.radiusFrac).toBeLessThanOrEqual(1);
  });

  it("measures knob separation in disc-radius fractions", () => {
    expect(
      knobDistance({ hue: 0, radiusFrac: 0.5 }, { hue: 180, radiusFrac: 0.5 }),
    ).toBeCloseTo(1);
    expect(
      knobDistance({ hue: 90, radiusFrac: 0.4 }, { hue: 90, radiusFrac: 0.6 }),
    ).toBeCloseTo(0.2);
  });

  it("warns yellow when bounds touch and red past half their combined radii", () => {
    expect(boundWarningLevel(0.1, 0.1, 0.21)).toBe("none");
    expect(boundWarningLevel(0.1, 0.1, 0.2)).toBe("touch");
    expect(boundWarningLevel(0.1, 0.1, 0.1)).toBe("touch");
    expect(boundWarningLevel(0.1, 0.1, 0.09)).toBe("overlap");
  });

  it("round-trips knob hue for chromatic colours", () => {
    expect(knobHue("#00FF00", 0, 4)).toBeCloseTo(120);
    expect(knobHue(colourAtDiscPoint(200, 0.5), 0, 4)).toBeCloseTo(200);
  });
});
