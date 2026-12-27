import { describe, expect, it } from "vitest";
import { describePayload } from "@/features/studio/payloadEstimate";

describe("payload character estimates", () => {
  it("reports raw capacity and a compressed character estimate", () => {
    const estimate = describePayload(520);
    expect(estimate.rawChars).toBe(520);
    expect(estimate.rawKind).toBe("short message or bio");
    expect(estimate.compressedChars).not.toBeNull();
    expect(estimate.compressedChars!).toBeGreaterThan(520);
    expect(estimate.compressedKind).toMatch(/^\+\d+% · /);
  });

  it("keeps zero capacity free of NaN estimates", () => {
    const estimate = describePayload(0);
    expect(estimate.rawChars).toBe(0);
    expect(estimate.compressedChars).toBeNull();
    expect(estimate.compressedKind).toBeNull();
  });
});
