import { describe, expect, it } from "vitest";
import { buildNeonSchedule, rankGroups } from "@/components/NeonSignal";

describe("neon signal schedule", () => {
  const base = {
    flickers: 3,
    speed: 1,
    stagger: 0.045,
    delay: 0.15,
    order: "random" as const,
    seed: 0,
  };

  it("gives every character at least one strike and a deterministic finish", () => {
    const first = buildNeonSchedule(6, base);
    const second = buildNeonSchedule(6, base);
    expect(first).toEqual(second);
    expect(first.chars).toHaveLength(6);
    expect(first.total).toBeGreaterThan(0);
    for (const char of first.chars) {
      expect(char.pulses.filter((pulse) => pulse.lit).length).toBeGreaterThan(0);
      expect(Math.max(...char.pulses.map((pulse) => pulse.at))).toBeLessThanOrEqual(char.litAt);
    }
  });

  it("respects order, flickers=0 and speed", () => {
    const clean = buildNeonSchedule(4, { ...base, flickers: 0, order: "start" });
    expect(clean.chars.every((char) => char.pulses.length === 1)).toBe(true);
    expect(clean.chars[0].pulses[0].at).toBeLessThan(clean.chars[3].pulses[0].at);
    const fast = buildNeonSchedule(4, { ...base, speed: 2 });
    expect(fast.total).toBeLessThan(buildNeonSchedule(4, base).total);
  });

  it("groups characters that share a rank", () => {
    const custom = buildNeonSchedule(6, { ...base, flickers: 0, order: [0, 0, 1, 2, 3, 4] });
    const starts = custom.chars.map((char) => char.pulses[0].at);
    expect(starts[0]).toBe(starts[1]);
    expect(starts[1]).toBeLessThan(starts[2]);
    expect(starts[2]).toBeLessThan(starts[3]);
    expect(starts[3]).toBeLessThan(starts[4]);
    expect(starts[4]).toBeLessThan(starts[5]);
    expect(custom.chars[0].pulses).toEqual(custom.chars[1].pulses);
    expect(custom.chars[1].litAt).toBeLessThan(starts[2]);
    expect(custom.chars[2].litAt).toBeLessThan(starts[3]);
    expect(custom.chars[5].litAt).toBe(custom.total);
  });

  it("splits the idle flicker into ranked groups", () => {
    expect(rankGroups([0, 0, 1, 2, 3, 4], 6)).toEqual([[0, 1], [2], [3], [4], [5]]);
    expect(rankGroups(undefined, 3)).toEqual([[0], [1], [2]]);
  });
});
