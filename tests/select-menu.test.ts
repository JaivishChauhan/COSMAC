import { describe, expect, it } from "vitest";
import {
  firstEnabledIndex,
  lastEnabledIndex,
  placeDropdown,
  stepEnabledIndex,
  type SelectOption,
} from "@/features/studio/selectMenuHelpers";

const options: SelectOption[] = [
  { value: "a", label: "Alpha" },
  { value: "b", label: "Beta", disabled: true },
  { value: "c", label: "Gamma" },
  { value: "d", label: "Delta" },
];

describe("select menu keyboard order", () => {
  it("finds the first and last enabled options", () => {
    expect(firstEnabledIndex(options)).toBe(0);
    expect(lastEnabledIndex([{ value: "x", label: "X", disabled: true }, ...options])).toBe(4);
  });

  it("steps over disabled options and wraps", () => {
    expect(stepEnabledIndex(options, 0, 1)).toBe(2);
    expect(stepEnabledIndex(options, 2, -1)).toBe(0);
    expect(stepEnabledIndex(options, 0, -1)).toBe(3);
    expect(stepEnabledIndex(options, 3, 1)).toBe(0);
  });

  it("returns -1 when no option is enabled", () => {
    const disabled = [{ value: "x", label: "X", disabled: true }];
    expect(firstEnabledIndex(disabled)).toBe(-1);
    expect(lastEnabledIndex(disabled)).toBe(-1);
    expect(stepEnabledIndex(disabled, 0, 1)).toBe(-1);
  });
});

describe("placeDropdown", () => {
  it("opens below when there is room", () => {
    const layout = placeDropdown({
      trigger: { left: 100, right: 260, top: 200, bottom: 238 },
      menuWidth: 180,
      menuHeight: 140,
      viewportWidth: 800,
      viewportHeight: 600,
    });
    expect(layout.placement).toBe("down");
    expect(layout.top).toBe(244);
    expect(layout.left).toBe(100);
    expect(layout.minWidth).toBe(160);
    expect(layout.maxHeight).toBe(300);
  });

  it("flips above near the bottom edge and clamps to the right edge", () => {
    const layout = placeDropdown({
      trigger: { left: 700, right: 760, top: 520, bottom: 558 },
      menuWidth: 180,
      menuHeight: 160,
      viewportWidth: 800,
      viewportHeight: 600,
    });
    expect(layout.placement).toBe("up");
    expect(layout.top).toBe(354);
    expect(layout.left).toBe(612);
  });

  it("caps height and keeps menu width at least trigger width", () => {
    const layout = placeDropdown({
      trigger: { left: 50, right: 250, top: 260, bottom: 298 },
      menuWidth: 120,
      menuHeight: 500,
      viewportWidth: 600,
      viewportHeight: 900,
    });
    expect(layout.placement).toBe("down");
    expect(layout.top).toBe(304);
    expect(layout.maxHeight).toBe(300);
    expect(layout.minWidth).toBe(200);
  });
});
