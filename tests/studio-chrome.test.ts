import { describe, expect, it } from "vitest";
import {
  nextMastheadReveal,
  shouldEngageStudioChrome,
} from "@/features/studio/studioChrome";
import { buildSymbolExportBaseName } from "@/features/studio/StudioControls";

describe("studio masthead reveal", () => {
  const headerBottom = 60;

  it("reveals only within the top half of the header, never inside the studio body", () => {
    expect(nextMastheadReveal(24, headerBottom)).toBe(true);
    expect(nextMastheadReveal(30, headerBottom)).toBe(true);
    expect(nextMastheadReveal(31, headerBottom)).toBe(false);
    expect(nextMastheadReveal(60, headerBottom)).toBe(false);
    expect(nextMastheadReveal(300, headerBottom)).toBe(false);
  });

  it("hides as soon as the pointer moves below the top half of the header", () => {
    expect(nextMastheadReveal(29, headerBottom)).toBe(true);
    expect(nextMastheadReveal(45, headerBottom)).toBe(false);
  });

  it("ignores upward sweeps from the middle of the studio", () => {
    for (const y of [480, 360, 240, 120, 90, 31]) {
      expect(nextMastheadReveal(y, headerBottom)).toBe(false);
    }
    expect(nextMastheadReveal(30, headerBottom)).toBe(true);
  });
});

describe("studio chrome engagement", () => {
  it("engages on desktop while entering and open, so the masthead hides during the enter scrolls", () => {
    expect(shouldEngageStudioChrome("entering", 0, 900, 900, false)).toBe(true);
    expect(shouldEngageStudioChrome("open", 0, 900, 900, false)).toBe(true);
    expect(shouldEngageStudioChrome("idle", 0, 900, 900, false)).toBe(false);
    expect(shouldEngageStudioChrome("leaving", 0, 900, 900, false)).toBe(false);
  });

  it("engages on compact layouts while the studio fills most of the viewport", () => {
    expect(shouldEngageStudioChrome("leaving", 0, 844, 900, true)).toBe(true);
    expect(shouldEngageStudioChrome("leaving", 12, 856, 900, true)).toBe(false);
    expect(shouldEngageStudioChrome("leaving", 0, 400, 900, true)).toBe(false);
  });
});

describe("symbol export filename", () => {
  it("formats short cosmac-shape-palette-colours names", () => {
    expect(
      buildSymbolExportBaseName({
        field: 6,
        colorVariant: "cmyk",
        colours: 4,
      }),
    ).toBe("cosmac-hex-cmyk-4");
    expect(
      buildSymbolExportBaseName({
        field: "circle",
        colorVariant: "Frosted Glass",
        colours: 16,
      }),
    ).toBe("cosmac-circle-frosted-glass-16");
    expect(
      buildSymbolExportBaseName({
        field: 8,
        colorVariant: "custom",
        colours: 2,
      }),
    ).toBe("cosmac-oct-custom-2");
  });
});
