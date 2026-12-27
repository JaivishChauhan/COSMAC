export const STUDIO_ENTER_RATIO = 0.34;
export const STUDIO_LEAVE_START_RATIO = 0.86;
export const STUDIO_LEAVE_RATIO = 0.32;

export type StudioScrollPhase = "idle" | "entering" | "open" | "leaving";

export interface StudioScrollState {
  enter: number;
  leave: number;
  phase: StudioScrollPhase;
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

export function studioScrollState(
  offsetY: number,
  travel: number,
  pinHeight: number,
): StudioScrollState {
  const safeTravel = Math.max(1, travel);
  const safePin = Math.max(1, pinHeight);
  const enterTravel = Math.max(1, Math.min(safePin * STUDIO_ENTER_RATIO, safeTravel * 0.5));
  const enterRaw = clamp01(offsetY / enterTravel);
  const enter = 1 - Math.pow(1 - enterRaw, 3);

  const leaveStart = safeTravel * STUDIO_LEAVE_START_RATIO;
  const leaveDistance = Math.max(
    1,
    safeTravel * (1 - STUDIO_LEAVE_START_RATIO) + safePin * STUDIO_LEAVE_RATIO,
  );
  const leaveRaw = clamp01((offsetY - leaveStart) / leaveDistance);
  const leave = leaveRaw * leaveRaw * (3 - 2 * leaveRaw);

  const phase: StudioScrollPhase =
    offsetY <= 0
      ? "idle"
      : offsetY < enterTravel
        ? "entering"
        : offsetY < leaveStart
          ? "open"
          : "leaving";

  return { enter, leave, phase };
}
