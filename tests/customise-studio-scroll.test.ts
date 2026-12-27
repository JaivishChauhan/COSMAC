import { describe, expect, it } from "vitest";
import { studioScrollState } from "@/features/studio/customiseScroll";

describe("studio scroll timeline", () => {
  it("stays collapsed and idle before the runway is reached", () => {
    expect(studioScrollState(-400, 1500, 1000)).toEqual({
      enter: 0,
      leave: 0,
      phase: "idle",
    });
    expect(studioScrollState(0, 1500, 1000)).toEqual({
      enter: 0,
      leave: 0,
      phase: "idle",
    });
  });

  it("is fully open at the jump offset and stays open through the dwell range", () => {
    const jumped = studioScrollState(360, 1500, 1000);
    expect(jumped.enter).toBe(1);
    expect(jumped.leave).toBe(0);
    expect(jumped.phase).toBe("open");

    const halfEnter = studioScrollState(170, 1500, 1000);
    expect(halfEnter.enter).toBeGreaterThan(0);
    expect(halfEnter.enter).toBeLessThan(1);
    expect(halfEnter.phase).toBe("entering");

    const dwell = studioScrollState(1200, 1500, 1000);
    expect(dwell).toEqual({ enter: 1, leave: 0, phase: "open" });
  });

  it("leaves monotonically across pin release without exceeding one", () => {
    const beforeRelease = studioScrollState(1500, 1500, 1000);
    const afterRelease = studioScrollState(1700, 1500, 1000);
    const settled = studioScrollState(2200, 1500, 1000);

    expect(beforeRelease.phase).toBe("leaving");
    expect(beforeRelease.leave).toBeGreaterThan(0);
    expect(afterRelease.leave).toBeGreaterThan(beforeRelease.leave);
    expect(afterRelease.leave).toBeLessThan(1);
    expect(settled.leave).toBe(1);
    expect(settled.enter).toBe(1);
  });

  it("keeps finite values for degenerate measurements", () => {
    const state = studioScrollState(50, 0, 0);
    expect(Number.isFinite(state.enter)).toBe(true);
    expect(Number.isFinite(state.leave)).toBe(true);
    expect(state.enter).toBeGreaterThanOrEqual(0);
    expect(state.enter).toBeLessThanOrEqual(1);
    expect(state.leave).toBeGreaterThanOrEqual(0);
    expect(state.leave).toBeLessThanOrEqual(1);
  });
});
