import { describe, expect, it } from "vitest";
import {
  buildStudioTour,
  formatMagicByte,
  geometryForPattern,
  magicByteFor,
  supportsPockets,
  type StudioTourInput,
  type StudioTourStep,
} from "@/features/studio/studioWalkthrough";
import {
  DEFAULT_CONFIG,
  PALETTE_PRESETS,
  encodeSymbolOutcome,
  type SymbolConfig,
} from "@/features/studio/cosmac";
import { compressPayload } from "@/core/shared/compress";
import { describePayload } from "@/features/studio/payloadEstimate";
import { activeCellScale } from "@/features/studio/StudioControls";

function stepById(steps: readonly StudioTourStep[], id: StudioTourStep["id"]): StudioTourStep {
  const step = steps.find((item) => item.id === id);
  if (!step) throw new Error(`Missing tour step: ${id}`);
  return step;
}

function statValue(steps: readonly StudioTourStep[], id: StudioTourStep["id"], label: string): string {
  const stat = stepById(steps, id).stats.find((item) => item.label === label);
  if (!stat) throw new Error(`Missing stat "${label}" in step ${id}`);
  return stat.value;
}

function statNote(steps: readonly StudioTourStep[], id: StudioTourStep["id"], label: string): string {
  const stat = stepById(steps, id).stats.find((item) => item.label === label);
  if (!stat?.note) throw new Error(`Missing stat note "${label}" in step ${id}`);
  return stat.note;
}

function fmt(value: number): string {
  return value.toLocaleString("en-US");
}

const baseConfig: SymbolConfig = {
  ...DEFAULT_CONFIG,
  pattern: "dot",
  cells: "square",
  colours: 8,
  ecLevel: "M",
  field: "circle",
  autoCellScale: true,
  cellScale: 1,
  dualChannel: true,
  interstitial: true,
};

function makeInput(overrides: Partial<SymbolConfig> = {}): StudioTourInput {
  const config = { ...baseConfig, ...overrides };
  const outcome = encodeSymbolOutcome(config);
  return { config, result: outcome.result };
}

describe("studio walkthrough tour", () => {
  it("maps module patterns to lattices and pocket support", () => {
    expect(geometryForPattern("hex")).toBe("hex");
    expect(geometryForPattern("triangle")).toBe("triangle");
    for (const pattern of [
      "square",
      "dot",
      "octagon",
      "diamond",
      "star",
      "squircle",
      "cross",
    ] as const) {
      expect(geometryForPattern(pattern)).toBe("square");
    }
    for (const pattern of ["dot", "octagon", "diamond", "star", "cross"] as const) {
      expect(supportsPockets(pattern)).toBe(true);
    }
    for (const pattern of ["hex", "triangle", "square", "squircle"] as const) {
      expect(supportsPockets(pattern)).toBe(false);
    }
  });

  it("computes magic byte feature flags", () => {
    expect(magicByteFor({})).toBe(0xa7);
    expect(magicByteFor({ compressed: true })).toBe(0xa8);
    expect(magicByteFor({ dualChannel: true })).toBe(0xa9);
    expect(magicByteFor({ interstitial: true })).toBe(0xab);
    expect(magicByteFor({ compressed: true, dualChannel: true })).toBe(0xaa);
    expect(
      magicByteFor({ compressed: true, dualChannel: true, interstitial: true }),
    ).toBe(0xae);
    expect(formatMagicByte(0xad)).toBe("0xAD");
  });

  it("builds live steps for the real studio controls", () => {
    const input = makeInput();
    expect(input.result).not.toBeNull();
    const result = input.result!;
    const config = input.config;
    const steps = buildStudioTour(input);

    expect(steps.map((step) => step.id)).toEqual([
      "content",
      "style",
      "colours",
      "tune",
      "verify",
      "export",
    ]);
    expect(steps.map((step) => step.target)).toEqual(steps.map((step) => step.id));
    expect(steps.map((step) => step.index)).toEqual([
      "01",
      "02",
      "03",
      "04",
      "05",
      "06",
    ]);
    expect(steps.map((step) => step.tab)).toEqual([
      "style",
      "style",
      "colour",
      "tune",
      undefined,
      undefined,
    ]);

    const rawBytes = new TextEncoder().encode(config.text);
    const compressed = compressPayload(rawBytes).compressed;
    const loadPercent = Math.max(
      2,
      Math.min(100, Math.round((result.payloadBytes / result.capacityBytes) * 100)),
    );
    const displayedScale = activeCellScale(config, result);
    const payloadEstimate = describePayload(result.capacityBytes);
    const grid = `${result.rows}×${result.cols}`;

    expect(statValue(steps, "content", "Input")).toBe(`${fmt(rawBytes.length)} bytes`);
    expect(statValue(steps, "content", "Encoded")).toBe(
      `${fmt(result.payloadBytes)} bytes`,
    );
    expect(statNote(steps, "content", "Encoded")).toBe(
      compressed ? "Compressed" : "Raw",
    );
    expect(statValue(steps, "content", "Used")).toBe(`${loadPercent}%`);

    expect(statValue(steps, "style", "Preset")).toBe("Custom");
    expect(statValue(steps, "style", "Shape")).toBe("Circle");
    expect(statValue(steps, "style", "Pattern")).toBe("Dot");
    expect(statNote(steps, "style", "Pattern")).toBe("square");

    expect(statValue(steps, "colours", "Colours")).toBe("8");
    expect(statNote(steps, "colours", "Colours")).toBe("4 bits/cell");
    expect(statValue(steps, "colours", "Palette")).toBe(PALETTE_PRESETS.cmyk.label);
    expect(statValue(steps, "colours", "Base depth")).toBe("3 bits");

    expect(statValue(steps, "tune", "Error correction")).toBe("M");
    expect(statNote(steps, "tune", "Error correction")).toBe("Medium · balanced");
    expect(statValue(steps, "tune", "Version")).toBe("Auto");
    expect(statValue(steps, "tune", "Density")).toBe(displayedScale.toFixed(2));

    expect(statValue(steps, "verify", "Check")).toBe("Local in browser");
    expect(statValue(steps, "verify", "Grid")).toBe(grid);
    expect(statValue(steps, "verify", "Estimate")).toBe(
      `~${fmt(payloadEstimate.rawChars)} chars`,
    );

    expect(statValue(steps, "export", "Vector")).toBe("SVG");
    expect(statValue(steps, "export", "Images")).toBe("PNG · JPG · WebP · JXL · PDF");
    expect(statValue(steps, "export", "Status")).toBe("Ready");
  });

  it("handles fixed versions, custom palettes, and null results", () => {
    const fixedInput = makeInput({
      version: 2,
      text: "https://cosmac.dev",
      autoCellScale: false,
      cellScale: 0.7,
      colours: 4,
      dualChannel: false,
      interstitial: false,
    });
    expect(fixedInput.result).not.toBeNull();
    const fixedSteps = buildStudioTour(fixedInput);
    expect(statValue(fixedSteps, "tune", "Version")).toBe("v2");
    expect(statValue(fixedSteps, "tune", "Density")).toBe("1.00");

    const customConfig: SymbolConfig = {
      ...baseConfig,
      colours: 4,
      customPalette: ["#112233", "#445566", "#778899", "#AABBCC"],
      text: "",
    };
    const customSteps = buildStudioTour({ config: customConfig, result: null });
    expect(statValue(customSteps, "colours", "Palette")).toBe("Custom");
    expect(statValue(customSteps, "content", "Encoded")).toBe("—");
    expect(statValue(customSteps, "content", "Used")).toBe("—");
    expect(statValue(customSteps, "verify", "Grid")).toBe("—");
    expect(statValue(customSteps, "verify", "Estimate")).toBe("—");
    expect(statValue(customSteps, "export", "Status")).toBe("Unavailable");
  });

  it("keeps step body and prompt concise for readability", () => {
    const steps = buildStudioTour(makeInput());
    for (const step of steps) {
      expect(step.body.length).toBeLessThanOrEqual(110);
      expect(step.prompt.length).toBeLessThanOrEqual(65);
    }
  });
});
