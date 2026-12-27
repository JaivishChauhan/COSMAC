import { describe, expect, it } from "vitest";
import { bubbleCharClass, nearestBubbleChar } from "@/components/BubbleText";

describe("bubbleCharClass", () => {
  it("keeps every character at base style without hover", () => {
    expect(bubbleCharClass(null, 0)).toBe("bubble-text__char");
    expect(bubbleCharClass(null, 4)).toBe("bubble-text__char");
  });

  it("weights the hovered character, its neighbors and second neighbors", () => {
    expect(bubbleCharClass(2, 2)).toBe("bubble-text__char is-near-0");
    expect(bubbleCharClass(2, 1)).toBe("bubble-text__char is-near-1");
    expect(bubbleCharClass(2, 3)).toBe("bubble-text__char is-near-1");
    expect(bubbleCharClass(2, 0)).toBe("bubble-text__char is-near-2");
    expect(bubbleCharClass(2, 4)).toBe("bubble-text__char is-near-2");
    expect(bubbleCharClass(2, 5)).toBe("bubble-text__char");
  });

  it("picks the nearest character from pointer coordinates, including gaps", () => {
    const boxes = Array.from({ length: 5 }, (_, index) => ({
      left: index * 20,
      top: 0,
      width: 16,
      height: 24,
    }));
    expect(nearestBubbleChar(boxes, 2, 10)).toBe(0);
    expect(nearestBubbleChar(boxes, 19, 10)).toBe(1);
    expect(nearestBubbleChar(boxes, 90, 12)).toBe(4);
    expect(nearestBubbleChar(boxes, 130, 12)).toBe(4);
    expect(nearestBubbleChar([], 10, 10)).toBe(-1);
  });
});
