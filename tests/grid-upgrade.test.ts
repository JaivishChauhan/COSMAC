import { describe, expect, it } from "vitest";
import { detectGridUpgrade, gridLayoutKey, type GridSnapshot } from "@/features/studio/gridUpgrade";
import { DEFAULT_CONFIG } from "@/features/studio/cosmac";

describe("grid upgrade detection", () => {
  const previous: GridSnapshot = {
    layoutKey: "hex|rect|8|M|false|false",
    rows: 21,
    cols: 21,
    payloadBytes: 60,
    capacityBytes: 64,
  };

  it("reports an upgrade when the payload exceeds the previous grid capacity", () => {
    const current: GridSnapshot = {
      ...previous,
      rows: 25,
      cols: 25,
      payloadBytes: 70,
      capacityBytes: 96,
    };
    expect(detectGridUpgrade(previous, current, false)).toEqual({
      fromRows: 21,
      fromCols: 21,
      toRows: 25,
      toCols: 25,
      fromCapacityBytes: 64,
    });
  });

  it("ignores first renders, failures, layout changes and non-upgrades", () => {
    const current: GridSnapshot = { ...previous, rows: 25, cols: 25, payloadBytes: 70 };
    expect(detectGridUpgrade(null, current, false)).toBeNull();
    expect(detectGridUpgrade(previous, current, true)).toBeNull();
    expect(
      detectGridUpgrade({ ...previous, layoutKey: "square|rect|8|M|false|false" }, current, false),
    ).toBeNull();
    expect(detectGridUpgrade(previous, { ...previous, payloadBytes: 64 }, false)).toBeNull();
    expect(
      detectGridUpgrade(
        previous,
        { ...previous, rows: 25, cols: 25, payloadBytes: 64, capacityBytes: 96 },
        false,
      ),
    ).toBeNull();
  });

  it("detects auto-sized grid growth even when both grids report version 0", () => {
    const before: GridSnapshot = {
      layoutKey: "square|square|8|M|false|false",
      rows: 12,
      cols: 12,
      payloadBytes: 11,
      capacityBytes: 16,
    };
    const after: GridSnapshot = {
      layoutKey: before.layoutKey,
      rows: 14,
      cols: 14,
      payloadBytes: 17,
      capacityBytes: 35,
    };
    expect(detectGridUpgrade(before, after, false)).toEqual({
      fromRows: 12,
      fromCols: 12,
      toRows: 14,
      toCols: 14,
      fromCapacityBytes: 16,
    });
  });

  it("builds distinct layout keys for capacity-affecting settings", () => {
    const base = gridLayoutKey(DEFAULT_CONFIG, "hex");
    expect(gridLayoutKey({ ...DEFAULT_CONFIG, ecLevel: "H" }, "hex")).not.toBe(base);
    expect(gridLayoutKey({ ...DEFAULT_CONFIG, field: 6 }, "hex")).not.toBe(base);
    expect(gridLayoutKey({ ...DEFAULT_CONFIG, dualChannel: true }, "hex")).not.toBe(base);
    expect(gridLayoutKey({ ...DEFAULT_CONFIG, version: 1 }, "hex")).not.toBe(base);
    expect(gridLayoutKey({ ...DEFAULT_CONFIG, version: 1 }, "hex")).not.toBe(
      gridLayoutKey({ ...DEFAULT_CONFIG, version: 2 }, "hex"),
    );
    expect(gridLayoutKey(DEFAULT_CONFIG, "square")).not.toBe(base);
  });
});
