import type { NeonSignalProps } from "./NeonSignal";

export const COSMAC_IDLE_ORDER = [0, 0, 1, 2, 3, 4] as const;

export const cosmacNeonProps = {
  text: "COSMAC",
  glowColor: "var(--accent)",
  unlit: "outline",
  outlineWidth: 1,
  outlineOpacity: 0.28,
  glow: 0.6,
  glowSize: 1,
  flash: 1,
  flickers: 3,
  speed: 1,
  stagger: 0.045,
  delay: 0.15,
  order: "random",
  trigger: "view",
  interference: 1,
  interferenceRadius: 90,
  clickCycle: true,
  instability: 0.3,
  instabilityOrder: COSMAC_IDLE_ORDER,
  loop: false,
  loopDelay: 6,
  seed: 0,
  paused: false,
  style: { fontSize: "clamp(2.25rem, 8vw, 88px)", fontWeight: 600 },
} satisfies Omit<NeonSignalProps, "color">;
