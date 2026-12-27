import { describe, expect, it } from "vitest";
import { placePicker } from "@/features/studio/pickerPlacement";

describe("placePicker", () => {
  it("opens downward when the full panel fits below", () => {
    expect(placePicker(320, 500, 400)).toEqual({ placement: "down", maxHeight: null });
  });

  it("flips upward when below is tight and above fits", () => {
    expect(placePicker(320, 400, 200)).toEqual({ placement: "up", maxHeight: null });
  });

  it("chooses the roomier side and caps height with an inner scroll when neither fits", () => {
    expect(placePicker(400, 300, 250)).toEqual({ placement: "up", maxHeight: 294 });
    expect(placePicker(400, 200, 300)).toEqual({ placement: "down", maxHeight: 294 });
  });

  it("never collapses the capped panel below 96px", () => {
    expect(placePicker(400, 40, 20)).toEqual({ placement: "up", maxHeight: 96 });
  });
});
