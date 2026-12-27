import { describe, expect, it } from "vitest";
import { themeWaveOrder } from "@/utils/themeWave";

describe("theme wave order", () => {
  it("restarts the wave immediately on rapid alternating clicks instead of queueing", () => {
    expect(themeWaveOrder("dark", "light", false)).toBe("start");
    expect(themeWaveOrder("light", "dark", true)).toBe("restart");
    expect(themeWaveOrder("dark", "light", true)).toBe("restart");
  });

  it("ignores requests that match the current target theme", () => {
    expect(themeWaveOrder("light", "light", false)).toBe("ignore");
    expect(themeWaveOrder("dark", "dark", true)).toBe("ignore");
  });
});
