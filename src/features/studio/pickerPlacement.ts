export type PickerPlacement = "up" | "down";

export function placePicker(
  height: number,
  spaceUp: number,
  spaceDown: number,
  gap = 6,
): { placement: PickerPlacement; maxHeight: number | null } {
  const up = Math.max(0, spaceUp - gap);
  const down = Math.max(0, spaceDown - gap);
  const placement: PickerPlacement =
    height <= down ? "down" : height <= up ? "up" : up > down ? "up" : "down";
  const available = placement === "up" ? up : down;
  return {
    placement,
    maxHeight: height > available ? Math.max(96, Math.floor(available)) : null,
  };
}
