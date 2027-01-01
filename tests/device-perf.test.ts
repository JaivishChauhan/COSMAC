import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isLowEndDevice,
  isTouchPrimaryDevice,
  prefersReducedMotion,
  shouldReduceEffects,
} from "@/utils/devicePerf";

describe("devicePerf", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("detects low-end devices from hardwareConcurrency, deviceMemory, and saveData", () => {
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });

    vi.stubGlobal("navigator", { hardwareConcurrency: 4 });
    expect(isLowEndDevice()).toBe(true);
    expect(shouldReduceEffects()).toBe(true);

    vi.stubGlobal("navigator", { hardwareConcurrency: 8, deviceMemory: 4 });
    expect(isLowEndDevice()).toBe(true);

    vi.stubGlobal("navigator", { hardwareConcurrency: 8, deviceMemory: 8, connection: { saveData: true } });
    expect(isLowEndDevice()).toBe(true);

    vi.stubGlobal("navigator", { hardwareConcurrency: 8, deviceMemory: 8, connection: { effectiveType: "2g" } });
    expect(isLowEndDevice()).toBe(true);

    vi.stubGlobal("navigator", { hardwareConcurrency: 8, deviceMemory: 8, connection: { effectiveType: "4g" } });
    expect(isLowEndDevice()).toBe(false);
    expect(shouldReduceEffects()).toBe(false);
  });

  it("detects prefers-reduced-motion and touch-primary devices", () => {
    vi.stubGlobal("navigator", { hardwareConcurrency: 12, deviceMemory: 16 });
    vi.stubGlobal("window", {
      matchMedia: (query: string) => ({
        matches: query === "(prefers-reduced-motion: reduce)" || query === "(pointer: coarse)",
      }),
    });
    expect(prefersReducedMotion()).toBe(true);
    expect(isTouchPrimaryDevice()).toBe(true);
    expect(shouldReduceEffects()).toBe(true);
  });
});
