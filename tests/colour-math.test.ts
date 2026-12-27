import { describe, expect, it } from "vitest";
import {
  SCAN_SAFE_DELTA_E,
  deltaE00,
  hexToHsv,
  nearestClash,
  nearestSafeColour,
} from "@/features/studio/colour-math";

describe("colour math", () => {
  it("scores perceptual distance, not raw RGB", () => {
    expect(deltaE00("#E00000", "#E00000")).toBe(0);
    expect(deltaE00("#000000", "#FFFFFF")).toBeCloseTo(100, 0);
    expect(deltaE00("#E00000", "#CB2900")).toBeLessThan(5);
    expect(deltaE00("#E00000", "#F08080")).toBeGreaterThan(20);
  });

  it("finds the nearest sibling colour", () => {
    const clash = nearestClash("#E00000", ["#00C000", "#CB2900"]);
    expect(clash?.colour).toBe("#CB2900");
    expect(clash?.deltaE).toBeCloseTo(4.08, 1);
    expect(nearestClash("#E00000", [])).toBeNull();
  });

  it("nudges a same-family colour to a scannable shade of the same hue", () => {
    const safe = nearestSafeColour("#E00000", ["#CB2900"]);
    expect(safe).not.toBeNull();
    expect(deltaE00(safe!, "#CB2900")).toBeGreaterThanOrEqual(SCAN_SAFE_DELTA_E - 1e-9);
    expect(hexToHsv(safe!).h).toBeCloseTo(hexToHsv("#E00000").h, 0);
  });

  it("keeps greys achromatic when it looks for a safe shade", () => {
    const safe = nearestSafeColour("#808080", ["#8A8A8A"]);
    expect(safe).not.toBeNull();
    expect(deltaE00(safe!, "#8A8A8A")).toBeGreaterThanOrEqual(SCAN_SAFE_DELTA_E - 1e-9);
    expect(hexToHsv(safe!).s).toBe(0);
  });

  it("leaves an unconstrained colour alone", () => {
    expect(nearestSafeColour("#E00000", [])).toBe("#E00000");
  });
});
