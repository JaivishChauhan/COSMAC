import { describe, expect, it } from "vitest";
import { formatWheelLabStorage, parseWheelLabStorage } from "@/features/studio/color-wheel-core";
import { paletteFor } from "@/features/studio/cosmac";

const FOUR_POSITIONS = [
  { hue: 0, radiusFrac: 0.12 },
  { hue: 187.5, radiusFrac: 0.64 },
  { hue: 350, radiusFrac: 0.78 },
  { hue: 50.25, radiusFrac: 1 },
];

describe("wheel lab storage", () => {
  it("round-trips count, preset, custom palette and positions", () => {
    const raw = formatWheelLabStorage({
      count: 4,
      palettePreset: "neon",
      customPalette: ["#ff0000", "#00FF00", "#0000ff", "#123456"],
      positions: FOUR_POSITIONS,
    });
    const parsed = parseWheelLabStorage(raw);
    expect(parsed).toEqual({
      count: 4,
      palettePreset: "neon",
      customPalette: ["#FF0000", "#00FF00", "#0000FF", "#123456"],
      positions: FOUR_POSITIONS,
    });
    expect(
      paletteFor({
        colours: parsed!.count,
        palettePreset: parsed!.palettePreset!,
        customPalette: parsed!.customPalette,
      }),
    ).toEqual(["#FF0000", "#00FF00", "#0000FF", "#123456"]);
  });

  it("round-trips a preset palette without a custom palette", () => {
    const raw = formatWheelLabStorage({
      count: 4,
      palettePreset: "vivid",
      positions: FOUR_POSITIONS,
    });
    expect("customPalette" in JSON.parse(raw)).toBe(false);
    const parsed = parseWheelLabStorage(raw);
    expect(parsed).toEqual({
      count: 4,
      palettePreset: "vivid",
      customPalette: undefined,
      positions: FOUR_POSITIONS,
    });
  });

  it("accepts legacy position records, wrapping hues and omitting palette fields", () => {
    const raw = JSON.stringify({
      count: 2,
      positions: [
        { hue: -30, radiusFrac: 0 },
        { hue: 400, radiusFrac: 0.5 },
      ],
    });
    const parsed = parseWheelLabStorage(raw);
    expect(parsed?.count).toBe(2);
    expect(parsed?.positions).toEqual([
      { hue: 330, radiusFrac: 0 },
      { hue: 40, radiusFrac: 0.5 },
    ]);
    expect(parsed?.palettePreset).toBeUndefined();
    expect(parsed?.customPalette).toBeUndefined();
  });

  it("drops custom palettes too short to drive the palette", () => {
    const raw = formatWheelLabStorage({
      count: 4,
      palettePreset: "vivid",
      customPalette: ["#FF0000", "#00FF00"],
      positions: FOUR_POSITIONS,
    });
    expect(parseWheelLabStorage(raw)?.customPalette).toBeUndefined();
  });

  it("rejects malformed records and invalid fields", () => {
    expect(parseWheelLabStorage(null)).toBeNull();
    expect(parseWheelLabStorage("not json")).toBeNull();
    expect(parseWheelLabStorage("null")).toBeNull();
    expect(parseWheelLabStorage("[]")).toBeNull();
    const valid = {
      count: 2,
      palettePreset: "vivid",
      positions: FOUR_POSITIONS.slice(0, 2),
    };
    expect(parseWheelLabStorage(JSON.stringify({ ...valid, count: 3 }))).toBeNull();
    expect(
      parseWheelLabStorage(JSON.stringify({ ...valid, positions: FOUR_POSITIONS.slice(0, 1) })),
    ).toBeNull();
    expect(
      parseWheelLabStorage(
        JSON.stringify({ ...valid, positions: [{ hue: 0, radiusFrac: 1.1 }, valid.positions[1]] }),
      ),
    ).toBeNull();
    expect(
      parseWheelLabStorage(
        JSON.stringify({ ...valid, positions: [{ hue: 0, radiusFrac: -0.1 }, valid.positions[1]] }),
      ),
    ).toBeNull();
    expect(
      parseWheelLabStorage(
        JSON.stringify({ ...valid, positions: [null, valid.positions[1]] }),
      ),
    ).toBeNull();
    expect(parseWheelLabStorage(JSON.stringify({ ...valid, palettePreset: "unknown" }))).toBeNull();
    expect(
      parseWheelLabStorage(JSON.stringify({ ...valid, customPalette: ["#FF0000"] })),
    ).toBeNull();
    expect(
      parseWheelLabStorage(
        JSON.stringify({ ...valid, customPalette: ["#FF0000", "#GG0000"] }),
      ),
    ).toBeNull();
  });
});
